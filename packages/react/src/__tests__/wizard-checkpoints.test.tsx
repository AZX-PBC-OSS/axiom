// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AccessEntry,
  CompiledMessage,
  CompiledSchema,
  ExprNode,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { FormProvider, useForm, useWizard } from '@azx-pbc/axiom-react';
import type { Wizard } from '@azx-pbc/axiom-react';

afterEach(cleanup);

function plain(source: string): CompiledMessage {
  return { source, nodes: [{ kind: 'content', value: source }], locale: 'en' };
}

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const literal = (domain: 'string' | 'decimal', value: string): ExprNode => ({
  kind: 'literal',
  domain,
  value,
});
const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const FALSE: ExprNode = { kind: 'literal', domain: 'boolean', value: false };

/**
 * Four declared pages, one of them hidden and free of fields.
 *
 * Page one carries a required value and a numeric rule, page two is untouched by either, and the
 * hidden page sits between page two and the last as the step a move has to skip. A hidden field
 * (`f_secret`) and a server-tier check (`f_remote`) sit on page one to prove neither blocks.
 */
const SCHEMA: CompiledSchema = {
  schemaId: 'react_wizard_checkpoints_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_ref', primitive: 'string', control: 'text' },
    { fieldId: 'f_qty', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_remote', primitive: 'string', control: 'text' },
    { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
    { fieldId: 'f_end', primitive: 'string', control: 'text' },
  ],
  messages: {
    'step.intake': { en: plain('Intake') },
    'step.details': { en: plain('Details') },
    'step.hidden': { en: plain('Never shown') },
    'step.end': { en: plain('End') },
    'required.ref': { en: plain('The reference is required.') },
  },
  rules: [
    {
      ruleId: 'r_ref_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_ref',
      evaluateOn: 'client',
      expr: TRUE,
      messageKey: 'required.ref',
    },
    {
      ruleId: 'r_qty_minimum',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_qty',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'step.intake',
      expr: {
        kind: 'compare',
        op: '>=',
        args: [path('f_qty'), literal('decimal', '0')],
      },
    },
    {
      // The server settles this one; the device only knows the question is open.
      ruleId: 'r_remote',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_remote',
      severity: 'block',
      evaluateOn: 'server',
      messageKey: 'step.details',
      expr: {
        kind: 'compare',
        op: '!=',
        args: [path('f_remote'), literal('string', 'bad')],
      },
    },
    {
      // A field a visible rule hides never blocks, whatever its requirement says.
      ruleId: 'r_secret_visible',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_secret',
      evaluateOn: 'client',
      expr: FALSE,
    },
    {
      ruleId: 'r_secret_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_secret',
      evaluateOn: 'client',
      expr: TRUE,
    },
  ],
  layout: [
    {
      kind: 'wizard',
      children: [
        {
          kind: 'step',
          stepId: 'w_intake',
          titleKey: 'step.intake',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_ref', colSpan: 1 },
            { kind: 'field', fieldId: 'f_qty', colSpan: 1 },
            { kind: 'field', fieldId: 'f_remote', colSpan: 1 },
            { kind: 'field', fieldId: 'f_secret', colSpan: 1 },
          ],
        },
        {
          kind: 'step',
          stepId: 'w_details',
          titleKey: 'step.details',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_note', colSpan: 1 }],
        },
        {
          kind: 'step',
          stepId: 'w_hidden',
          titleKey: 'step.hidden',
          columns: 1,
          visibleWhen: FALSE,
          children: [{ kind: 'heading', titleKey: 'step.hidden' }],
        },
        {
          kind: 'step',
          stepId: 'w_end',
          titleKey: 'step.end',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_end', colSpan: 1 }],
        },
      ],
    },
  ],
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_ref', access: 'read_write' },
  { fieldId: 'f_qty', access: 'read_write' },
  { fieldId: 'f_remote', access: 'read_write' },
  { fieldId: 'f_secret', access: 'read_write' },
  { fieldId: 'f_note', access: 'read_write' },
  { fieldId: 'f_end', access: 'read_write' },
];

/**
 * The published facts, in maps rather than mutable fields on a prop: a component reads the
 * wizard once per render and records it as a value, which the React Compiler rules accept.
 */
interface Probe {
  readonly wizards: Map<string, Wizard>;
  readonly writes: Map<string, (fieldId: string, value: WireValue) => void>;
}

function createProbe(): Probe {
  return { wizards: new Map(), writes: new Map() };
}

function Probe({
  probe,
  id = 'form',
}: {
  readonly probe: Probe;
  readonly id?: string;
}): React.ReactElement {
  const wizard = useWizard();
  const form = useForm();
  probe.wizards.set(id, wizard);
  probe.writes.set(id, (fieldId, value) => {
    form.setValue(fieldId, value);
  });
  return <p data-step={wizard.stepId ?? ''} />;
}

function Harness({
  probe,
  values,
  initialStepId,
}: {
  readonly probe: Probe;
  readonly values: Readonly<Record<string, WireValue>>;
  readonly initialStepId?: string;
}): React.ReactElement {
  return (
    <FormProvider
      compiled={SCHEMA}
      initialValues={values}
      access={ACCESS}
      {...(initialStepId === undefined ? {} : { initialStepId })}
    >
      <Probe probe={probe} />
    </FormProvider>
  );
}

function wizardOf(probe: Probe, id = 'form'): Wizard {
  const wizard = probe.wizards.get(id);
  if (wizard === undefined) throw new Error('the wizard never rendered');
  return wizard;
}

function write(probe: Probe, fieldId: string, value: WireValue, id = 'form'): void {
  const write = probe.writes.get(id);
  if (write === undefined) throw new Error('the form never rendered');
  write(fieldId, value);
}

/** The status a checkpoint states, by step id. */
function statusOf(wizard: Wizard, stepId: string): string | undefined {
  return wizard.steps.find((step) => step.stepId === stepId)?.status;
}

function problemsOf(wizard: Wizard, stepId: string): number | undefined {
  return wizard.steps.find((step) => step.stepId === stepId)?.problemCount;
}

function DualHarness({
  probe,
  values,
}: {
  readonly probe: Probe;
  readonly values: Readonly<Record<string, WireValue>>;
}): React.ReactElement {
  return (
    <FormProvider compiled={SCHEMA} initialValues={values} access={ACCESS}>
      <Probe probe={probe} id="header" />
      <Probe probe={probe} id="footer" />
    </FormProvider>
  );
}

describe('the wizard checkpoint facts', () => {
  it('seeds the shared cursor from the starting step the provider names', () => {
    const seeded: Probe = createProbe();
    render(
      <Harness probe={seeded} values={{ f_note: 'seen', f_end: 'end' }} initialStepId="w_end" />,
    );
    expect(wizardOf(seeded).stepId).toBe('w_end');

    cleanup();
    const hidden: Probe = createProbe();
    render(
      <Harness probe={hidden} values={{ f_note: 'seen', f_end: 'end' }} initialStepId="w_hidden" />,
    );
    // A declared but hidden page is seeded and reconciled to the nearest visible one.
    expect(wizardOf(hidden).stepId).toBe('w_end');

    cleanup();
    const stale: Probe = createProbe();
    render(
      <Harness probe={stale} values={{ f_note: 'seen', f_end: 'end' }} initialStepId="w_missing" />,
    );
    // An id the layout does not declare is ignored rather than seeded.
    expect(wizardOf(stale).stepId).toBe('w_intake');
  });

  it('states the current page, the unvisited pages, and why it cannot advance', () => {
    const probe: Probe = createProbe();
    render(<Harness probe={probe} values={{ f_note: 'seen', f_end: 'end' }} />);

    const wizard = wizardOf(probe);
    expect(wizard.steps.map((step) => [step.stepId, step.index, step.status])).toEqual([
      ['w_intake', 0, 'current'],
      ['w_details', 1, 'unvisited'],
      ['w_end', 2, 'unvisited'],
    ]);
    expect(wizard.canAdvance).toBe(false);
    // The required reference names itself; the hidden field and the deferred check do not.
    expect(wizard.blockedBy.map((problem) => problem.kind)).toEqual(['field']);
    const first = wizard.blockedBy[0];
    expect(first?.kind === 'field' ? first.blocker.kind : undefined).toBe('required');
    expect(problemsOf(wizard, 'w_intake')).toBe(1);
    // The hidden step is not a checkpoint at all.
    expect(wizard.stepIds).toContain('w_hidden');
    expect(wizard.visibleStepIds).not.toContain('w_hidden');
    expect(wizard.steps.some((step) => step.stepId === 'w_hidden')).toBe(false);
  });

  it('counts the numeric rule alongside the required value, and refuses next without throwing', () => {
    const probe: Probe = createProbe();
    render(<Harness probe={probe} values={{ f_note: 'seen', f_end: 'end' }} />);

    act(() => write(probe, 'f_qty', '-5'));
    act(() => write(probe, 'f_ref', 'REF-1'));

    const wizard = wizardOf(probe);
    expect(wizard.canAdvance).toBe(false);
    expect(wizard.blockedBy).toHaveLength(1);
    expect(problemsOf(wizard, 'w_intake')).toBe(1);

    act(() => write(probe, 'f_ref', null));
    // Two problems: the required value and the numeric rule.
    expect(problemsOf(wizardOf(probe), 'w_intake')).toBe(2);
    expect(wizardOf(probe).blockedBy).toHaveLength(2);

    // A refused move is silent: the cursor does not move and nothing is thrown.
    expect(() => {
      act(() => wizardOf(probe).next());
    }).not.toThrow();
    expect(wizardOf(probe).stepId).toBe('w_intake');
  });

  it('advances a clean page without requiring later pages, then completes it', () => {
    const probe: Probe = createProbe();
    render(<Harness probe={probe} values={{ f_note: 'seen', f_end: 'end' }} />);

    act(() => write(probe, 'f_ref', 'REF-1'));
    act(() => write(probe, 'f_qty', '5'));
    expect(wizardOf(probe).canAdvance).toBe(true);
    expect(wizardOf(probe).blockedBy).toEqual([]);

    act(() => wizardOf(probe).next());
    expect(page(wizardOf(probe).stepId)).toBe('w_details');
    expect(statusOf(wizardOf(probe), 'w_intake')).toBe('complete');
    expect(statusOf(wizardOf(probe), 'w_details')).toBe('current');
    // Page two was not required for page one's advance, and it is untouched and clean.
    expect(problemsOf(wizardOf(probe), 'w_details')).toBe(0);
  });

  it('keeps a page’s values across Back and re-allows the forward move', () => {
    const probe: Probe = createProbe();
    render(<Harness probe={probe} values={{ f_note: 'seen', f_end: 'end' }} />);

    act(() => write(probe, 'f_ref', 'REF-1'));
    act(() => write(probe, 'f_qty', '5'));
    act(() => wizardOf(probe).next());
    act(() => wizardOf(probe).previous());

    expect(wizardOf(probe).stepId).toBe('w_intake');
    expect(statusOf(wizardOf(probe), 'w_intake')).toBe('current');
    expect(statusOf(wizardOf(probe), 'w_details')).toBe('complete');
    // The page was clean when left, so it is clean now: the values are the session's.
    expect(wizardOf(probe).canAdvance).toBe(true);
    expect(wizardOf(probe).blockedBy).toEqual([]);
  });

  it('shares one cursor and one checkpoint answer between two callers', () => {
    const probe = createProbe();
    render(<DualHarness probe={probe} values={{ f_note: 'seen', f_end: 'end' }} />);

    const header = wizardOf(probe, 'header');
    const footer = wizardOf(probe, 'footer');
    expect(header.stepId).toBe('w_intake');
    expect(footer.stepId).toBe('w_intake');
    expect(header.steps).toEqual(footer.steps);
    expect(footer.canAdvance).toBe(false);

    act(() => write(probe, 'f_ref', 'REF-1', 'footer'));
    act(() => write(probe, 'f_qty', '5', 'footer'));
    expect(wizardOf(probe, 'footer').canAdvance).toBe(true);

    // One caller moves; the other reads the new cursor and the identical statuses.
    act(() => wizardOf(probe, 'header').next());
    expect(wizardOf(probe, 'footer').stepId).toBe('w_details');
    expect(wizardOf(probe, 'header').steps).toEqual(wizardOf(probe, 'footer').steps);
    expect(statusOf(wizardOf(probe, 'footer'), 'w_intake')).toBe('complete');
  });

  it('skips the hidden step in both directions', () => {
    const probe: Probe = createProbe();
    render(<Harness probe={probe} values={{ f_note: 'seen', f_end: 'end' }} />);

    act(() => write(probe, 'f_ref', 'REF-1'));
    act(() => write(probe, 'f_qty', '5'));
    act(() => wizardOf(probe).next());
    expect(wizardOf(probe).stepId).toBe('w_details');

    act(() => wizardOf(probe).next());
    // The hidden page is not visited: next from Details lands on End.
    expect(wizardOf(probe).stepId).toBe('w_end');
    expect(statusOf(wizardOf(probe), 'w_details')).toBe('complete');

    act(() => wizardOf(probe).previous());
    expect(wizardOf(probe).stepId).toBe('w_details');
  });
});

/** The page a cursor names, so a failing case names the step rather than `undefined`. */
function page(stepId: string | undefined): string {
  if (stepId === undefined) throw new Error('the cursor names no step');
  return stepId;
}
