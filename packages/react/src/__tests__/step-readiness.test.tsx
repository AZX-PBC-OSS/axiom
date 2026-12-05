// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AccessEntry,
  CompiledField,
  CompiledMessage,
  CompiledSchema,
  ExprNode,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { FormProvider, useForm, useFormState, useStep } from '@azx-pbc/axiom-react';
import type { FormSummary, StepState } from '@azx-pbc/axiom-react';

afterEach(cleanup);

function plain(source: string): CompiledMessage {
  return { source, nodes: [{ kind: 'content', value: source }], locale: 'en' };
}

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const text = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });
const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const FALSE: ExprNode = { kind: 'literal', domain: 'boolean', value: false };

/** A gate item that fails while the note is still absent, so the last page stays closed. */
const notePresent: ExprNode = { kind: 'call', op: 'present', args: [path('f_note')] };

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_intro', primitive: 'string', control: 'text' },
  { fieldId: 'f_side', primitive: 'string', control: 'text' },
  { fieldId: 'f_note', primitive: 'string', control: 'textarea' },
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row_id' },
    minItems: 1,
    fields: [
      { fieldId: 'f_row_id', primitive: 'string', control: 'text' },
      { fieldId: 'f_cell', primitive: 'string', control: 'text' },
    ],
  },
];

/**
 * A three-page flow: page one has a field a later page does not place, page two holds a
 * required field and an array whose row requirement names a member, and page three carries a
 * gate. The gate is not a step blocker; it is the step's own verdict.
 */
const STEP_SCHEMA: CompiledSchema = {
  schemaId: 'react_step_readiness_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
  primaryGateId: 'g_final',
  messages: {
    'step.intro': { en: plain('Intro') },
    'step.details': { en: plain('Details') },
    'step.final': { en: plain('Final') },
    'required.note': { en: plain('The note is required.') },
    'required.cell': { en: plain('This cell is required.') },
    'validate.side': { en: plain('The side value cannot be bad.') },
    'validate.record': { en: plain('The record itself is refused.') },
    'gate.final': { en: plain('The note must be present.') },
  },
  rules: [
    {
      // A record-scope failure names no field, so no page owns it: it is the form's reason.
      ruleId: 'r_record',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.record',
      expr: FALSE,
    },
    {
      ruleId: 'r_side',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_side',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.side',
      expr: { kind: 'compare', op: '!=', args: [path('f_side'), text('bad')] },
    },
    {
      ruleId: 'r_note_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_note',
      evaluateOn: 'client',
      messageKey: 'required.note',
      expr: TRUE,
    },
    {
      ruleId: 'r_cell_required',
      kind: 'required',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_cell',
      evaluateOn: 'client',
      messageKey: 'required.cell',
      expr: TRUE,
    },
    {
      ruleId: 'g_final',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      expr: TRUE,
      gate: {
        hard: true,
        items: [{ itemId: 'i_final', expr: notePresent, messageKey: 'gate.final' }],
      },
    },
  ],
  layout: [
    {
      kind: 'wizard',
      children: [
        {
          kind: 'step',
          stepId: 'w_intro',
          titleKey: 'step.intro',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_intro', colSpan: 1 },
            { kind: 'field', fieldId: 'f_side', colSpan: 1 },
          ],
        },
        {
          kind: 'step',
          stepId: 'w_details',
          titleKey: 'step.details',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_note', colSpan: 1 },
            { kind: 'field', fieldId: 'f_rows', colSpan: 1 },
          ],
        },
        {
          kind: 'step',
          stepId: 'w_final',
          titleKey: 'step.final',
          gateId: 'g_final',
          columns: 1,
          children: [{ kind: 'heading', titleKey: 'step.final' }],
        },
      ],
    },
  ],
};

/**
 * The same three pages, with the last one hidden. An instruction-only step is the one a
 * `visibleWhen` may hide; the gate is detached because a gated step is data.
 */
const HIDDEN_FINAL_SCHEMA: CompiledSchema = {
  ...STEP_SCHEMA,
  layout: (STEP_SCHEMA.layout ?? []).map((node) => {
    if (node.kind !== 'wizard') return node;
    return {
      ...node,
      children: node.children.map((step) =>
        step.stepId === 'w_final'
          ? {
              kind: 'step' as const,
              stepId: step.stepId,
              titleKey: step.titleKey,
              columns: step.columns,
              visibleWhen: FALSE,
              children: step.children,
            }
          : step,
      ),
    };
  }),
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_intro', access: 'read_write' },
  { fieldId: 'f_side', access: 'read_write' },
  { fieldId: 'f_note', access: 'read_write' },
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_id', access: 'read_only' },
  { fieldId: 'f_cell', access: 'read_write' },
];

const ROWS_OK: readonly WireValue[] = [{ f_row_id: 'r1', f_cell: 'one' }];
const ROWS_MISSING: readonly WireValue[] = [{ f_row_id: 'r1', f_cell: null }];

interface CaptureLog {
  readonly steps: Map<string, StepState>;
  readonly writes: Map<string, (fieldId: string, value: WireValue) => void>;
  readonly summaries: Map<string, FormSummary>;
}

function createLog(): CaptureLog {
  return { steps: new Map(), writes: new Map(), summaries: new Map() };
}

function stepOf(log: CaptureLog, stepId: string): StepState {
  const step = log.steps.get(stepId);
  if (step === undefined) throw new Error(`${stepId} never rendered`);
  return step;
}

function summaryOf(log: CaptureLog): FormSummary {
  const summary = log.summaries.get('form');
  if (summary === undefined) throw new Error('the summary never rendered');
  return summary;
}

function write(log: CaptureLog, fieldId: string, value: WireValue): void {
  const setValue = log.writes.get('form');
  if (setValue === undefined) throw new Error('the form never rendered');
  setValue(fieldId, value);
}

function StepReader({ log }: { readonly log: CaptureLog }): React.ReactElement {
  const intro = useStep('w_intro');
  const details = useStep('w_details');
  const final = useStep('w_final');
  const summary = useFormState();
  const form = useForm();
  log.steps.set('w_intro', intro);
  log.steps.set('w_details', details);
  log.steps.set('w_final', final);
  log.summaries.set('form', summary);
  log.writes.set('form', (fieldId, value) => {
    form.setValue(fieldId, value);
  });
  return <p>{`${intro.stepId}:${String(intro.ready)}`}</p>;
}

interface HarnessProps {
  readonly log: CaptureLog;
  readonly values: Readonly<Record<string, WireValue>>;
  readonly schema?: CompiledSchema;
}

function Harness({ log, values, schema = STEP_SCHEMA }: HarnessProps): React.ReactElement {
  return (
    <FormProvider compiled={schema} initialValues={values} access={ACCESS}>
      <StepReader log={log} />
    </FormProvider>
  );
}

describe('per-step readiness', () => {
  it('reads each page from the summary and leaves an unstated gate alone', () => {
    const log = createLog();
    render(<Harness log={log} values={{ f_intro: 'start', f_side: 'ok', f_rows: ROWS_MISSING }} />);

    const intro = stepOf(log, 'w_intro');
    expect(intro.ready).toBe(true);
    expect(intro.blockers).toEqual([]);
    expect(intro.gate).toBeUndefined();
    expect(intro.gateId).toBeUndefined();

    const details = stepOf(log, 'w_details');
    expect(details.ready).toBe(false);
    const note = details.blockers.find((blocker) => blocker.fieldId === 'f_note');
    expect(note?.kind).toBe('required');
    expect(note?.kind === 'required' ? note.messageKey : undefined).toBe('required.note');

    const final = stepOf(log, 'w_final');
    expect(final.gate?.outcome).toBe('BLOCKED');
    expect(final.gate?.open).toBe(false);
    // A gate item is the step's verdict, never one of its field blockers.
    expect(final.blockers).toEqual([]);
    expect(final.ready).toBe(false);

    act(() => write(log, 'f_note', 'ready'));
    expect(stepOf(log, 'w_final').gate?.open).toBe(true);
    expect(stepOf(log, 'w_final').ready).toBe(true);
  });

  it('attributes a row-scoped requirement to the page that places its array', () => {
    const log = createLog();
    render(<Harness log={log} values={{ f_intro: 'start', f_side: 'ok', f_rows: ROWS_MISSING }} />);

    const details = stepOf(log, 'w_details');
    const cell = details.blockers.find((blocker) => blocker.fieldId === 'f_cell');
    expect(cell?.kind).toBe('required');
    expect(cell?.kind === 'required' ? cell.rowKey : undefined).toBe('r1');
    expect(cell?.kind === 'required' ? cell.messageKey : undefined).toBe('required.cell');

    const intro = stepOf(log, 'w_intro');
    expect(intro.blockers).toEqual([]);
    expect(intro.ready).toBe(true);
  });

  it('owns a count refusal but leaves a record-scope reason to the form', () => {
    const log = createLog();
    render(
      <Harness
        log={log}
        values={{ f_intro: 'start', f_side: 'ok', f_note: 'ready', f_rows: [] }}
      />,
    );

    const details = stepOf(log, 'w_details');
    const count = details.blockers.find((blocker) => blocker.kind === 'cardinality');
    expect(count?.kind).toBe('cardinality');
    expect(count?.fieldId).toBe('f_rows');
    expect(count?.kind === 'cardinality' ? count.bound : undefined).toBe('minItems');

    // The record-scope rule states a blocking reason with no field, so no page may claim it.
    const owned = details.blockers.some(
      (blocker) => blocker.kind === 'rule' && blocker.messageKey === 'validate.record',
    );
    expect(owned).toBe(false);
    expect(summaryOf(log).blockers).toContainEqual(
      expect.objectContaining({ kind: 'rule', messageKey: 'validate.record' }),
    );
    expect(details.ready).toBe(false);
    expect(stepOf(log, 'w_intro').blockers).toEqual([]);
  });

  it('does not let a field failure block a page that does not place the field', () => {
    const log = createLog();
    render(
      <Harness
        log={log}
        values={{ f_intro: 'start', f_side: 'ok', f_note: 'ready', f_rows: ROWS_OK }}
      />,
    );
    expect(stepOf(log, 'w_details').ready).toBe(true);
    expect(stepOf(log, 'w_final').ready).toBe(true);

    act(() => write(log, 'f_side', 'bad'));

    const intro = stepOf(log, 'w_intro');
    expect(intro.ready).toBe(false);
    const side = intro.blockers.find((blocker) => blocker.fieldId === 'f_side');
    expect(side?.kind).toBe('rule');
    expect(side?.kind === 'rule' ? side.messageKey : undefined).toBe('validate.side');

    // Page one's failure is page one's: neither later page places f_side.
    expect(stepOf(log, 'w_details').ready).toBe(true);
    expect(stepOf(log, 'w_details').blockers).toEqual([]);
    expect(stepOf(log, 'w_final').ready).toBe(true);
    expect(stepOf(log, 'w_final').blockers).toEqual([]);
  });

  it('flips ready on the keystroke that resolves the blocker, with no submit', () => {
    const log = createLog();
    render(<Harness log={log} values={{ f_intro: 'start', f_side: 'ok', f_rows: ROWS_OK }} />);

    const details = stepOf(log, 'w_details');
    expect(details.ready).toBe(false);
    expect(details.blockers.map((blocker) => blocker.fieldId)).toEqual(['f_note']);

    act(() => write(log, 'f_note', 'resolved'));

    expect(stepOf(log, 'w_details').blockers).toEqual([]);
    expect(stepOf(log, 'w_details').ready).toBe(true);
    // The answer came from the derived summary the write published; no submission sealed a
    // report to produce it.
    const summary = summaryOf(log);
    expect(summary.isSubmitted).toBe(false);
    expect(summary.submitCount).toBe(0);
    expect(summary.isSubmitting).toBe(false);
  });

  it('reports a hidden step as never ready and never owning a blocker', () => {
    const log = createLog();
    render(
      <Harness
        log={log}
        schema={HIDDEN_FINAL_SCHEMA}
        values={{ f_intro: 'start', f_side: 'ok', f_rows: ROWS_MISSING }}
      />,
    );

    const final = stepOf(log, 'w_final');
    expect(final.visible).toBe(false);
    expect(final.blockers).toEqual([]);
    expect(final.ready).toBe(false);
  });
});
