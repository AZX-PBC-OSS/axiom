// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  useForm,
  useFormState,
  useFormatMessage,
  useGate,
  useLayout,
  useLayoutNode,
  useMessage,
  useSection,
  useStep,
  useWizard,
} from '@azx-pbc/axiom-react';
import type { GateView, LayoutSlice, StepState, Wizard } from '@azx-pbc/axiom-react';
import { ADVANCED_ACCESS, ADVANCED_SCHEMA, ADVANCED_VALUES, SLOT } from './advanced-fixture.js';

afterEach(cleanup);

const MONEY: WireValue = { minor: '120000', currency: 'USD', scale: 2 };

interface Log {
  readonly renders: Map<string, number>;
  readonly values: Map<string, unknown>;
  readonly writes: Map<string, (fieldId: string, value: WireValue) => void>;
  readonly messages: Map<string, string | readonly string[]>;
}

function createLog(): Log {
  return { renders: new Map(), values: new Map(), writes: new Map(), messages: new Map() };
}

function rendersOf(log: Log, key: string): number {
  return log.renders.get(key) ?? 0;
}

function valueOf<T>(log: Log, key: string): T | undefined {
  return log.values.get(key) as T | undefined;
}

function messageOf(log: Log, key: string): string {
  const value = log.messages.get(key);
  return typeof value === 'string' ? value : '';
}

function write(log: Log, fieldId: string, value: WireValue): void {
  const writer = log.writes.get('form');
  if (writer === undefined) throw new Error('the form never rendered');
  writer(fieldId, value);
}

/** The host's display formatter: the port the message layer asks for a structured value. */
function hostFormat(
  _name: string,
  value: WireValue,
  descriptor: string,
): string | number | boolean | undefined {
  if (descriptor === 'money') return `$${String((value as { minor: string }).minor)}`;
  if (descriptor === 'date') return 'March 1, 2026';
  if (descriptor === 'percentage') return `${String(value)}%`;
  if (descriptor === 'instant') return '09:00 UTC';
  if (descriptor === 'timeslot') return 'the 09:00 slot';
  return undefined;
}

/**
 * The artifact a section-over-an-array test evaluates: one collapsible section holding an array
 * whose second row omits a required member, so the form is blocked by failures that live on a
 * member row rather than on the array container.
 */
const ARRAY_SCHEMA: CompiledSchema = {
  schemaId: 'react_array_section_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_id' },
      fields: [
        { fieldId: 'f_row_id', primitive: 'string', control: 'text' },
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_qty_required',
      kind: 'required',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_qty',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
  ],
  messages: {
    'title.rows': {
      en: { source: 'Rows', nodes: [{ kind: 'content', value: 'Rows' }], locale: 'en' },
    },
  },
  layout: [
    {
      kind: 'section',
      sectionId: 'sec_rows',
      titleKey: 'title.rows',
      columns: 1,
      collapsible: true,
      defaultExpanded: false,
      children: [{ kind: 'field', fieldId: 'f_rows', colSpan: 1 }],
    },
  ],
};

const ARRAY_VALUES: Readonly<Record<string, WireValue>> = {
  f_rows: [
    { f_row_id: 'r1', f_qty: 1 },
    { f_row_id: 'r2', f_qty: null },
  ],
};

const ARRAY_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_id', access: 'read_only' },
  { fieldId: 'f_qty', access: 'read_write' },
];

const ARRAY_READ_ONLY_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_id', access: 'read_only' },
  { fieldId: 'f_qty', access: 'read_only' },
];

/**
 * The artifact a layout-message test evaluates: a section title declared in two locales and a
 * summary card whose title interpolates a money argument, so neither is answered by the
 * default-locale convenience alone.
 */
const TEXT_SCHEMA: CompiledSchema = {
  ...ADVANCED_SCHEMA,
  locales: ['en', 'fr'],
  defaultLocale: 'en',
  messages: {
    ...ADVANCED_SCHEMA.messages,
    'title.text': {
      en: { source: 'Main', nodes: [{ kind: 'content', value: 'Main' }], locale: 'en' },
      fr: { source: 'Principal', nodes: [{ kind: 'content', value: 'Principal' }], locale: 'fr' },
    },
    'title.amount': {
      en: {
        source: 'Total {amount}',
        nodes: [
          { kind: 'content', value: 'Total ' },
          { kind: 'argument', name: 'amount' },
        ],
        locale: 'en',
      },
    },
  },
  layout: [
    {
      kind: 'section',
      sectionId: 'sec_text',
      titleKey: 'title.text',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_line', colSpan: 1 }],
    },
    {
      kind: 'summary_card',
      titleKey: 'title.amount',
      params: { amount: { kind: 'path', path: 'f_price' } },
      readouts: [],
    },
  ],
};

function LayoutReaders({ log }: { readonly log: Log }): React.ReactElement {
  const layout = useLayout();
  const section = useSection('sec_collapsed');
  const summary = useLayoutNode('layout[2]');
  const primary = useGate();
  const other = useGate('g_other');
  const wizard = useWizard();
  const first = useStep('w_one');
  const middle = useStep('w_two');
  const form = useForm();
  const format = useFormatMessage(undefined, hostFormat);

  log.renders.set('layout', rendersOf(log, 'layout') + 1);
  log.renders.set('section', rendersOf(log, 'section') + 1);
  log.values.set('section', section);
  log.values.set('node', summary);
  log.values.set('gate', primary);
  log.values.set('other', other);
  log.values.set('wizard', wizard);
  log.values.set('first-step', first);
  log.writes.set('form', (fieldId, value) => {
    form.setValue(fieldId, value);
  });
  log.messages.set('money', format('msg.money', { amount: { value: MONEY, descriptor: 'money' } }));
  log.messages.set(
    'date',
    format('msg.date', { when: { value: '2026-03-01', descriptor: 'date' } }),
  );
  log.messages.set(
    'percentage',
    format('msg.pct', { pct: { value: '12.5', descriptor: 'percentage' } }),
  );
  log.messages.set('pluralOne', useMessage('msg.lines', { count: 1 }));
  log.messages.set('pluralTwo', useMessage('msg.lines', { count: 2 }));
  log.messages.set(
    'unusedStructured',
    useMessage('msg.lines', {
      count: 1,
      unused: { value: MONEY, descriptor: 'money' },
    }),
  );
  // Without the host's port, a structured value falls back to the key rather than to its
  // wire spelling.
  log.messages.set('fallbacks', [
    useMessage('msg.money', { amount: { value: MONEY, descriptor: 'money' } }),
    useMessage('msg.date', { when: { value: '2026-03-01', descriptor: 'date' } }),
    useMessage('msg.instant', { at: { value: '2026-03-01T09:00:00.000Z', descriptor: 'instant' } }),
    useMessage('msg.timeslot', { slot: { value: SLOT, descriptor: 'timeslot' } }),
    useMessage('msg.money', { amount: MONEY }),
    useMessage('msg.timeslot', { slot: SLOT }),
  ]);
  // A bare value carries no declared meaning, so its shape decides: the wire's own slot rule
  // names one, and a record the wire would refuse stays an ordinary record.
  log.messages.set('bareShape', [
    format('msg.timeslot', { slot: SLOT }),
    format('msg.timeslot', {
      slot: {
        slotId: 'slot-1',
        start: '2026-03-01T09:00:00.000Z',
        end: '2026-03-01T09:30:00.000Z',
      },
    }),
  ]);
  return (
    <div>
      <span data-testid="layout-nodes">{layout.length}</span>
      <span data-testid="first-visible">{String(first.visible)}</span>
      <span data-testid="middle-visible">{String(middle.visible)}</span>
      <span data-testid="middle-index">{middle.index}</span>
    </div>
  );
}

function Harness({
  log,
  schema = ADVANCED_SCHEMA,
}: {
  readonly log: Log;
  readonly schema?: CompiledSchema;
}): React.ReactElement {
  return (
    <FormProvider
      compiled={schema}
      initialValues={ADVANCED_VALUES}
      access={ADVANCED_ACCESS}
      showErrors="touched"
    >
      <LayoutReaders log={log} />
    </FormProvider>
  );
}

describe('the layout channel', () => {
  it('states a collapsed section’s two failures and keeps its identity across unrelated edits', () => {
    const log = createLog();
    render(<Harness log={log} />);
    expect(valueOf<LayoutSlice>(log, 'section')?.errorCount).toBe(2);
    expect(valueOf<LayoutSlice>(log, 'section')?.hasErrors).toBe(true);
    expect(valueOf<LayoutSlice>(log, 'section')?.visible).toBe(true);
    expect(valueOf<LayoutSlice>(log, 'section')?.text).toBe('Contact');

    const baseline = rendersOf(log, 'layout');
    for (let edit = 0; edit < 5; edit += 1) {
      act(() => write(log, 'f_other', `note-${String(edit)}`));
    }
    // No chrome predicate, message or readout moved, so the layout array keeps its identity and
    // the consumer is not rendered again.
    expect(rendersOf(log, 'layout')).toBe(baseline);

    // The opposite case: an edit the summary card reads does move the chrome.
    act(() => write(log, 'f_line', '11'));
    expect(rendersOf(log, 'layout')).toBeGreaterThan(baseline);
  });

  it('exposes a summary card’s readouts and text', () => {
    const log = createLog();
    render(<Harness log={log} />);
    expect(valueOf<LayoutSlice>(log, 'node')?.text).toBe('Summary');
    expect(valueOf<LayoutSlice>(log, 'node')?.readouts).toHaveLength(1);
    expect(valueOf<LayoutSlice>(log, 'node')?.readouts[0]?.labelKey).toBe('readout.lines');
    expect(document.querySelector('[data-testid="layout-nodes"]')?.textContent).toBe('4');
  });

  it('refuses a node or section the artifact does not declare', () => {
    function Missing(): React.ReactElement {
      useLayoutNode('layout[99]');
      return <span />;
    }
    expect(() =>
      render(
        <FormProvider
          compiled={ADVANCED_SCHEMA}
          initialValues={ADVANCED_VALUES}
          access={ADVANCED_ACCESS}
        >
          <Missing />
        </FormProvider>,
      ),
    ).toThrow(/layout node "layout\[99\]" is not declared/);
  });
});

describe('gates', () => {
  it('reads the primary gate and a named one from the same derived state', () => {
    const log = createLog();
    render(<Harness log={log} />);
    expect(valueOf<GateView>(log, 'gate')?.gateId).toBe('g_line');
    expect(valueOf<GateView>(log, 'gate')?.outcome).toBe('BLOCKED');
    expect(valueOf<GateView>(log, 'gate')?.open).toBe(false);
    expect(valueOf<GateView>(log, 'gate')?.items[0]?.itemId).toBe('i_line');
    expect(valueOf<GateView>(log, 'other')?.gateId).toBe('g_other');
    expect(valueOf<GateView>(log, 'other')?.outcome).toBe('OPEN');
    expect(valueOf<GateView>(log, 'other')?.open).toBe(true);
  });

  it('publishes new item params when the verdict is unchanged', () => {
    const schema: CompiledSchema = {
      ...ADVANCED_SCHEMA,
      rules: (ADVANCED_SCHEMA.rules ?? []).map((rule) => {
        if (rule.ruleId !== 'g_other' || rule.kind !== 'gate') return rule;
        return {
          ...rule,
          gate: {
            ...rule.gate,
            items: rule.gate.items.map((item) => ({
              ...item,
              params: { note: { kind: 'path', path: 'f_other' } },
            })),
          },
        };
      }),
    };
    const log = createLog();
    render(<Harness log={log} schema={schema} />);
    expect(valueOf<GateView>(log, 'other')?.items[0]?.params).toEqual({ note: 'note' });

    act(() => write(log, 'f_other', 'next'));

    expect(valueOf<GateView>(log, 'other')?.outcome).toBe('OPEN');
    expect(valueOf<GateView>(log, 'other')?.items[0]?.params).toEqual({ note: 'next' });
  });
});

describe('wizard steps', () => {
  it('does not attach the primary gate to a step that declares none', () => {
    const log = createLog();
    render(<Harness log={log} />);
    const first = valueOf<StepState>(log, 'first-step');
    expect(first?.gateId).toBeUndefined();
    expect(first?.gate).toBeUndefined();
  });

  it('skips the hidden middle step in both directions', () => {
    const log = createLog();
    render(<Harness log={log} />);
    const wizard = valueOf<Wizard>(log, 'wizard');
    if (wizard === undefined) throw new Error('the wizard never rendered');
    expect(wizard.stepIds).toEqual(['w_one', 'w_two', 'w_three']);
    expect(wizard.visibleStepIds).toEqual(['w_one', 'w_three']);
    expect(wizard.stepId).toBe('w_one');

    act(() => wizard.next());
    expect(valueOf<Wizard>(log, 'wizard')?.stepId).toBe('w_three');
    act(() => valueOf<Wizard>(log, 'wizard')?.previous());
    expect(valueOf<Wizard>(log, 'wizard')?.stepId).toBe('w_one');

    // The pure helpers answer the same question without moving the cursor.
    expect(valueOf<Wizard>(log, 'wizard')?.nextVisibleStepId('w_one')).toBe('w_three');
    expect(valueOf<Wizard>(log, 'wizard')?.previousVisibleStepId('w_three')).toBe('w_one');
    expect(valueOf<Wizard>(log, 'wizard')?.stepId).toBe('w_one');
  });

  it('keeps the cursor on the last step when there is no step after it', () => {
    const log = createLog();
    render(<Harness log={log} />);
    act(() => valueOf<Wizard>(log, 'wizard')?.setStepId('w_three'));
    expect(valueOf<Wizard>(log, 'wizard')?.stepId).toBe('w_three');

    // A next press on the last page has nowhere to go; it must not wrap back to the first
    // step and silently discard the flow position the user reached.
    act(() => valueOf<Wizard>(log, 'wizard')?.next());
    expect(valueOf<Wizard>(log, 'wizard')?.stepId).toBe('w_three');
    expect(valueOf<Wizard>(log, 'wizard')?.nextVisibleStepId('w_three')).toBeUndefined();
  });

  it('changes the cursor only through the returned setter', () => {
    const log = createLog();
    render(<Harness log={log} />);
    act(() => write(log, 'f_line', '9'));
    expect(valueOf<Wizard>(log, 'wizard')?.stepId).toBe('w_one');

    act(() => valueOf<Wizard>(log, 'wizard')?.setStepId('w_three'));
    expect(valueOf<Wizard>(log, 'wizard')?.stepId).toBe('w_three');
    expect(document.querySelector('[data-testid="middle-visible"]')?.textContent).toBe('false');
    expect(document.querySelector('[data-testid="first-visible"]')?.textContent).toBe('true');
    expect(document.querySelector('[data-testid="middle-index"]')?.textContent).toBe('1');
  });

  it('reconciles a declared-but-hidden cursor and refuses an undeclared id', () => {
    const log = createLog();
    render(<Harness log={log} />);
    const wizard = valueOf<Wizard>(log, 'wizard');
    if (wizard === undefined) throw new Error('the wizard never rendered');

    // `w_two` is declared and hidden: the cursor reconciles to the next visible step.
    act(() => wizard.setStepId('w_two'));
    expect(valueOf<Wizard>(log, 'wizard')?.stepId).toBe('w_three');

    expect(() => wizard.setStepId('w_missing')).toThrow(/not declared/u);
    expect(valueOf<Wizard>(log, 'wizard')?.stepId).toBe('w_three');
  });

  it('moves the cursor when the step it sits on becomes hidden', () => {
    const schema: CompiledSchema = {
      ...ADVANCED_SCHEMA,
      layout: (ADVANCED_SCHEMA.layout ?? []).map((node) => {
        if (node.kind !== 'wizard') return node;
        return {
          ...node,
          children: node.children.map((step) =>
            step.stepId === 'w_two'
              ? {
                  ...step,
                  visibleWhen: {
                    kind: 'compare',
                    op: '==',
                    args: [
                      { kind: 'path', path: 'f_other' },
                      { kind: 'literal', domain: 'string', value: 'note' },
                    ],
                  },
                }
              : step,
          ),
        };
      }),
    };
    const log = createLog();
    render(<Harness log={log} schema={schema} />);
    expect(valueOf<Wizard>(log, 'wizard')?.visibleStepIds).toEqual(['w_one', 'w_two', 'w_three']);

    act(() => valueOf<Wizard>(log, 'wizard')?.setStepId('w_two'));
    expect(valueOf<Wizard>(log, 'wizard')?.stepId).toBe('w_two');

    // The predicate now hides the page the cursor names; the host must not render a blank step.
    act(() => write(log, 'f_other', 'changed'));
    expect(valueOf<Wizard>(log, 'wizard')?.visibleStepIds).toEqual(['w_one', 'w_three']);
    expect(valueOf<Wizard>(log, 'wizard')?.stepId).toBe('w_three');
  });
});

describe('a section holding an array', () => {
  function ArrayReader({ log }: { readonly log: Log }): React.ReactElement {
    const section = useSection('sec_rows');
    const summary = useFormState();
    log.values.set('array-section', section);
    log.values.set('array-ready', summary.verdict === 'SUBMIT');
    return <span />;
  }

  function renderArray(access: readonly AccessEntry[], log: Log): void {
    render(
      <FormProvider compiled={ARRAY_SCHEMA} initialValues={ARRAY_VALUES} access={access}>
        <ArrayReader log={log} />
      </FormProvider>,
    );
  }

  it('reports the failures its member rows state', () => {
    const log = createLog();
    renderArray(ARRAY_ACCESS, log);

    // The form is blocked by one missing required member on row `r2`, and that failure lives
    // on the member's row rather than on the array container the section places.
    expect(log.values.get('array-ready')).toBe(false);
    const section = valueOf<LayoutSlice>(log, 'array-section');
    expect(section?.errorCount).toBe(1);
    expect(section?.hasErrors).toBe(true);
  });

  it('meets a read-only member into the section access', () => {
    const log = createLog();
    renderArray(ARRAY_READ_ONLY_ACCESS, log);

    const section = valueOf<LayoutSlice>(log, 'array-section');
    expect(section?.access).toBe('read_only');
    // A member the access answer states `read_only` is one no respondent may fill, so its gap is
    // the server's handoff rather than a section error nobody can clear (`RULES-2.1.1`).
    expect(section?.errorCount).toBe(0);
    expect(log.values.get('array-ready')).toBe(true);
  });
});

describe('layout messages', () => {
  function TextReader({ log }: { readonly log: Log }): React.ReactElement {
    const french = useFormatMessage('fr');
    const money = useFormatMessage(undefined, hostFormat);
    const section = useSection('sec_text', french);
    const card = useLayoutNode('layout[1]', money);
    log.values.set('text-section', section);
    log.values.set('text-card', card);
    return <span />;
  }

  it('resolves the same message as the render tree for another locale and a money param', () => {
    const log = createLog();
    render(
      <FormProvider compiled={TEXT_SCHEMA} initialValues={ADVANCED_VALUES} access={ADVANCED_ACCESS}>
        <TextReader log={log} />
      </FormProvider>,
    );

    // The default-locale convenience is the store's own slice; the host's formatter resolves
    // the locale the render tree uses, and the money argument only with the display port.
    const section = valueOf<LayoutSlice>(log, 'text-section');
    expect(section?.messageKey).toBe('title.text');
    expect(section?.text).toBe('Principal');

    const card = valueOf<LayoutSlice>(log, 'text-card');
    expect(card?.messageKey).toBe('title.amount');
    expect(card?.messageParams).toEqual({ amount: MONEY });
    expect(card?.text).toBe('Total $120000');
  });
});

describe('messages', () => {
  const originalIntl = Reflect.get(globalThis, 'Intl') as unknown;
  beforeAll(() => {
    Reflect.set(globalThis, 'Intl', undefined);
  });
  afterAll(() => {
    Reflect.set(globalThis, 'Intl', originalIntl);
  });

  it('renders structured values through the host port with no Intl', () => {
    const log = createLog();
    render(<Harness log={log} />);
    expect(messageOf(log, 'money')).toBe('$120000');
    expect(messageOf(log, 'date')).toBe('March 1, 2026');
    expect(messageOf(log, 'percentage')).toBe('12.5%');
  });

  it('keeps plural selection on the runtime’s own CLDR data', () => {
    const log = createLog();
    render(<Harness log={log} />);
    expect(messageOf(log, 'pluralOne')).toBe('1 line');
    expect(messageOf(log, 'pluralTwo')).toBe('2 lines');
  });

  it('ignores a structured param the compiled message never reads', () => {
    const log = createLog();
    render(<Harness log={log} />);
    expect(messageOf(log, 'unusedStructured')).toBe('1 line');
  });

  it('falls back to the message key when a structured value has no formatter', () => {
    const log = createLog();
    render(<Harness log={log} />);
    expect(log.messages.get('fallbacks')).toEqual([
      'msg.money',
      'msg.date',
      'msg.instant',
      'msg.timeslot',
      'msg.money',
      'msg.timeslot',
    ]);
  });

  it('classifies a bare value by the wire rule rather than by its member names', () => {
    const log = createLog();
    render(<Harness log={log} />);
    // The canonical slot is named by its shape; the three-member lookalike is a record the wire
    // refuses, so the host port is asked about a record and the message falls back to its key.
    expect(log.messages.get('bareShape')).toEqual(['the 09:00 slot', 'msg.timeslot']);
  });

  it('never consults the host locale database', () => {
    expect(Reflect.get(globalThis, 'Intl')).toBeUndefined();
  });
});
