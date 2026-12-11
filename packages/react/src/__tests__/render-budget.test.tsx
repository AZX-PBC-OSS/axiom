// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { memo, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  FormProvider,
  useField,
  useFieldArray,
  useForm,
  useFormState,
  useGate,
  useLayout,
  useLayoutNode,
  useSection,
} from '@azx-pbc/axiom-react';
import type {
  FieldArray,
  FormHandle,
  FormSummary,
  GateView,
  LayoutSlice,
} from '@azx-pbc/axiom-react';
import {
  ROWS_PER_ARRAY,
  SCALE_ACCESS,
  SCALE_SCHEMA,
  SCALE_VALUES,
  SCALAR_COUNT,
  rowsOf,
} from './render-scale-fixture.js';

/**
 * The render budget of one keystroke on a five-hundred-field form.
 *
 * Every interaction below states the set of components that may render, and the suite fails when
 * any other component renders at all. The readers are the test's own wrappers: each one bumps a
 * counter in its render body, so the numbers come from React's render calls and not from a
 * production counter the library could satisfy while re-rendering a tree.
 *
 * The form is large on purpose. A whole-tree re-render, a context value rebuilt on a value
 * change, or a subscription keyed by the form rather than the binding is invisible on a
 * five-field fixture and unmissable at five hundred.
 *
 * Mounting is per case and the budget is the exact delta, not a ceiling, so a fix that quietly
 * moves a render from one control to another is a failure rather than a rounding difference.
 */

afterEach(cleanup);

const SCALAR_IDS = Array.from(
  { length: SCALAR_COUNT },
  (_, index) => `f_${String(index).padStart(3, '0')}`,
);
const ROWS_A = rowsOf('ra').map((row) => String(row['f_ra_key']));
const ROWS_B = rowsOf('rb').map((row) => String(row['f_rb_key']));

/** One component's render count in one interaction. */
interface Budget {
  readonly component: string;
  readonly renders: number;
}

interface Mounted {
  readonly counts: Map<string, number>;
  readonly view: ReturnType<typeof render>;
}

/**
 * The render serial every row reader was mounted with.
 *
 * A re-render keeps its serial; a remount mints a new one. That is what separates "the list
 * re-rendered" from "the rows were replaced", which a count alone cannot state.
 */
let nextSerial = 0;
const serials = new Map<string, number>();

function bump(counts: Map<string, number>, component: string): void {
  counts.set(component, (counts.get(component) ?? 0) + 1);
}

function ScalarReader({
  fieldId,
  counts,
}: {
  readonly fieldId: string;
  readonly counts: Map<string, number>;
}): ReactElement {
  const field = useField(fieldId);
  bump(counts, `field:${fieldId}`);
  return (
    <input
      data-testid={fieldId}
      value={typeof field.value === 'string' ? field.value : ''}
      onChange={(event) => field.setValue(event.target.value)}
    />
  );
}

/**
 * A row control as a host writes one: keyed by the row identity `useFieldArray` publishes,
 * memoised because its props are primitives and a stable counter, and subscribed to its own
 * binding. The memo is the boundary that makes a list re-render (on an add or a remove) stop at
 * the surviving rows; it is not a blanket around the form.
 */
const RowReader = memo(function RowReader({
  fieldId,
  rowKey,
  counts,
}: {
  readonly fieldId: string;
  readonly rowKey: string;
  readonly counts: Map<string, number>;
}): ReactElement {
  const field = useField(fieldId, rowKey);
  const [serial] = useState(() => {
    nextSerial += 1;
    return nextSerial;
  });
  serials.set(`${fieldId}:${rowKey}`, serial);
  bump(counts, `row:${fieldId}:${rowKey}`);
  return (
    <input
      data-testid={`${fieldId}:${rowKey}`}
      value={typeof field.value === 'string' ? field.value : ''}
      onChange={(event) => field.setValue(event.target.value)}
    />
  );
});

function ArrayReader({
  fieldId,
  memberId,
  counts,
}: {
  readonly fieldId: 'rows_a' | 'rows_b';
  readonly memberId: string;
  readonly counts: Map<string, number>;
}): ReactElement {
  const array: FieldArray = useFieldArray(fieldId);
  bump(counts, `array:${fieldId}`);
  const newRow =
    fieldId === 'rows_a'
      ? { f_ra_key: 'new-a', f_ra_value: 'new' }
      : { f_rb_key: 'new-b', f_rb_value: 'new' };
  return (
    <div>
      {array.rows.map((row) => (
        <RowReader
          key={row.renderKey}
          fieldId={memberId}
          rowKey={String(row.rowKey)}
          counts={counts}
        />
      ))}
      <button type="button" data-testid={`append-${fieldId}`} onClick={() => array.append(newRow)}>
        add
      </button>
      <button
        type="button"
        data-testid={`remove-${fieldId}`}
        onClick={() => array.remove(String(array.rows[0]?.rowKey ?? ''))}
      >
        remove first
      </button>
    </div>
  );
}

function HandleReader({ counts }: { readonly counts: Map<string, number> }): ReactElement {
  // The handle never subscribes, so a component holding only it must never render for a value.
  const handle: FormHandle = useForm();
  bump(counts, 'handle');
  return (
    <span data-testid="handle">{typeof handle.handleSubmit === 'function' ? 'ready' : ''}</span>
  );
}

function SummaryReader({ counts }: { readonly counts: Map<string, number> }): ReactElement {
  const summary: FormSummary = useFormState();
  bump(counts, 'summary');
  return <span data-testid="summary">{summary.verdict}</span>;
}

function GateReader({
  gateId,
  counts,
}: {
  readonly gateId: string;
  readonly counts: Map<string, number>;
}): ReactElement {
  const gate: GateView | undefined = useGate(gateId);
  bump(counts, `gate:${gateId}`);
  return <span data-testid={`gate-${gateId}`}>{gate?.open === true ? 'open' : 'closed'}</span>;
}

function ChromeReader({
  nodeId,
  counts,
}: {
  readonly nodeId: string;
  readonly counts: Map<string, number>;
}): ReactElement {
  const slice: LayoutSlice = useLayoutNode(nodeId);
  bump(counts, `chrome:${nodeId}`);
  return <span data-testid={`chrome-${nodeId}`}>{slice.visible ? 'chrome' : 'hidden'}</span>;
}

function LayoutReader({ counts }: { readonly counts: Map<string, number> }): ReactElement {
  const views = useLayout();
  bump(counts, 'layout');
  return <span data-testid="layout">{String(views.length)}</span>;
}

function SectionReader({ counts }: { readonly counts: Map<string, number> }): ReactElement {
  const slice: LayoutSlice = useSection('sec_summary');
  bump(counts, 'section');
  return <span data-testid="section">{String(slice.errorCount)}</span>;
}

function Body({ counts }: { readonly counts: Map<string, number> }): ReactElement {
  return (
    <>
      {SCALAR_IDS.map((fieldId) => (
        <ScalarReader key={fieldId} fieldId={fieldId} counts={counts} />
      ))}
      <ArrayReader fieldId="rows_a" memberId="f_ra_value" counts={counts} />
      <ArrayReader fieldId="rows_b" memberId="f_rb_value" counts={counts} />
      <SummaryReader counts={counts} />
      <GateReader gateId="g_open" counts={counts} />
      <GateReader gateId="g_other" counts={counts} />
      <ChromeReader nodeId="layout[1]" counts={counts} />
      <ChromeReader nodeId="layout[2]" counts={counts} />
      <LayoutReader counts={counts} />
      <SectionReader counts={counts} />
      <HandleReader counts={counts} />
    </>
  );
}

function Harness({
  counts,
  tick = 0,
}: {
  readonly counts: Map<string, number>;
  readonly tick?: number;
}): ReactElement {
  // The children element is stable across the host's own re-render, so a consumer render after
  // `tick` moves can only come from a context value the provider replaced. A host that rebuilds
  // its children inline re-renders them with or without this library; that is React, not the
  // session.
  const body = useMemo(() => <Body counts={counts} />, [counts]);
  return (
    <FormProvider
      compiled={SCALE_SCHEMA}
      initialValues={SCALE_VALUES}
      access={SCALE_ACCESS}
      idPrefix="scale"
    >
      {body}
      <span data-testid="tick">{String(tick)}</span>
    </FormProvider>
  );
}

function mount(): Mounted {
  const counts = new Map<string, number>();
  const view = render(<Harness counts={counts} />);
  return { counts, view };
}

function at(testId: string): HTMLInputElement {
  const element = document.querySelector(`[data-testid="${testId}"]`);
  if (!(element instanceof HTMLInputElement)) throw new Error(`no input ${testId}`);
  return element;
}

function press(testId: string): void {
  const element = document.querySelector(`[data-testid="${testId}"]`);
  if (!(element instanceof HTMLButtonElement)) throw new Error(`no button ${testId}`);
  element.click();
}

/** One keystroke through the control the session published, not through a private setter. */
function type(testId: string, value: string): void {
  fireEvent.change(at(testId), { target: { value } });
}

function snapshot(counts: ReadonlyMap<string, number>): Map<string, number> {
  return new Map(counts);
}

/** The exact set of components that rendered since `before`, in component order. */
function renderedSince(
  before: ReadonlyMap<string, number>,
  after: ReadonlyMap<string, number>,
): readonly Budget[] {
  const moved: Budget[] = [];
  const components = new Set([...before.keys(), ...after.keys()]);
  for (const component of [...components].sort()) {
    const renders = (after.get(component) ?? 0) - (before.get(component) ?? 0);
    if (renders !== 0) moved.push({ component, renders });
  }
  return moved;
}

function sameBudget(left: readonly Budget[], right: readonly Budget[]): boolean {
  return (
    left.length === right.length &&
    left.every(
      (entry, index) =>
        entry.component === right[index]?.component && entry.renders === right[index]?.renders,
    )
  );
}

/**
 * Asserts one interaction's render set, naming every component and count it measured.
 *
 * The message is the report: `expected … measured …` with component names is what tells a later
 * reader which control leaked a render, rather than a diff of two anonymous arrays.
 */
function expectBudget(
  label: string,
  measured: readonly Budget[],
  expected: readonly Budget[],
): void {
  const spell = (entries: readonly Budget[]): string =>
    entries.length === 0
      ? 'no component'
      : entries.map((entry) => `${entry.component} ×${String(entry.renders)}`).join(', ');
  // `toEqual` is the assertion; the message is what a failing run prints first, so both the
  // measured set and the budget travel with the failure.
  expect(
    sameBudget(measured, expected),
    `${label}: measured ${spell(measured)}; budget ${spell(expected)}`,
  ).toBe(true);
}

const EXPECTED_COMPONENTS = [
  ...SCALAR_IDS.map((fieldId) => `field:${fieldId}`),
  ...ROWS_A.map((rowKey) => `row:f_ra_value:${rowKey}`),
  ...ROWS_B.map((rowKey) => `row:f_rb_value:${rowKey}`),
  'array:rows_a',
  'array:rows_b',
  'summary',
  'gate:g_open',
  'gate:g_other',
  'chrome:layout[1]',
  'chrome:layout[2]',
  'layout',
  'section',
  'handle',
].sort();

/** One interaction: what was done first, what is measured, and the exact renders allowed. */
interface Case {
  readonly label: string;
  readonly prepare?: (mounted: Mounted) => void;
  readonly run: (mounted: Mounted) => void;
  readonly budget: readonly Budget[];
}

const CASES: readonly Case[] = [
  {
    label: 'one keystroke in a scalar nothing reads',
    run: () => type('f_001', 'a'),
    // The edited control, and the summary because the form became dirty with this binding in
    // its `dirtyFields`. `f_012` has a visible rule that reads `f_001`; its answer cannot move
    // and it must not render.
    budget: [
      { component: 'field:f_001', renders: 1 },
      { component: 'summary', renders: 1 },
    ],
  },
  {
    label: 'a second keystroke in an already-dirty scalar',
    prepare: () => type('f_001', 'a'),
    run: () => type('f_001', 'ab'),
    // No summary fact moved: `dirtyFields`, validity and readiness already said what they say.
    budget: [{ component: 'field:f_001', renders: 1 }],
  },
  {
    label: 'a keystroke a compute rule and a validate rule read',
    run: () => type('f_000', 'x'),
    // `f_499` is computed from `f_000`; `f_010` is the subject of a validate rule that reads
    // `f_000` and becomes blocking when the two agree, which also moves the summary's verdict.
    budget: [
      { component: 'field:f_000', renders: 1 },
      { component: 'field:f_010', renders: 1 },
      { component: 'field:f_499', renders: 1 },
      { component: 'summary', renders: 1 },
    ],
  },
  {
    label: 'one keystroke in a row member',
    run: () => type('f_ra_value:ra3', 'edited'),
    // The row's own binding, and the summary because this binding joins `dirtyFields`. The
    // list subscribed to the array channel is not woken: row membership did not change.
    budget: [
      { component: 'row:f_ra_value:ra3', renders: 1 },
      { component: 'summary', renders: 1 },
    ],
  },
  {
    label: 'a second keystroke in an already-dirty row member',
    prepare: () => type('f_ra_value:ra3', 'a'),
    run: () => type('f_ra_value:ra3', 'ab'),
    budget: [{ component: 'row:f_ra_value:ra3', renders: 1 }],
  },
  {
    label: 'appending a row',
    run: () => press('append-rows_a'),
    // The list re-renders because its ordered identity moved, the new row mounts, and the
    // summary states the new container and row as dirty. Every surviving row keeps the props
    // and the instance it had.
    budget: [
      { component: 'array:rows_a', renders: 1 },
      { component: 'row:f_ra_value:new-a', renders: 1 },
      { component: 'summary', renders: 1 },
    ],
  },
  {
    label: 'removing a row',
    prepare: () => type('f_ra_value:ra3', 'a'),
    run: () => press('remove-rows_a'),
    // Only the list: the removed row held no dirty fact, and the container was already dirty.
    budget: [{ component: 'array:rows_a', renders: 1 }],
  },
  {
    label: 'an error raised on one row',
    run: () => type('f_ra_value:ra3', 'bad'),
    // The failing row states its message and the summary gains the blocking error.
    budget: [
      { component: 'row:f_ra_value:ra3', renders: 1 },
      { component: 'summary', renders: 1 },
    ],
  },
  {
    label: 'toggling a `visibleWhen` to show its chrome',
    run: () => type('f_003', 'show'),
    // The hideable block, the control it reads, and the whole layout because the published view
    // array genuinely changed — a host that renders the tree from `useLayout` must show the
    // chrome. The summary renders because `f_003` joins the dirty set. The fixed block beside it
    // keeps its slice and does not render.
    budget: [
      { component: 'chrome:layout[2]', renders: 1 },
      { component: 'field:f_003', renders: 1 },
      { component: 'layout', renders: 1 },
      { component: 'summary', renders: 1 },
    ],
  },
  {
    label: 'toggling a `visibleWhen` to hide its chrome',
    prepare: () => type('f_003', 'show'),
    run: () => type('f_003', 'hide'),
    budget: [
      { component: 'chrome:layout[2]', renders: 1 },
      { component: 'field:f_003', renders: 1 },
      { component: 'layout', renders: 1 },
    ],
  },
  {
    label: 'opening a gate',
    run: () => type('f_049', 'open'),
    // The item that moved the gate, the gate projection, and the summary verdict. The second
    // gate is decided too and states the same facts, so it must not render.
    budget: [
      { component: 'field:f_049', renders: 1 },
      { component: 'gate:g_open', renders: 1 },
      { component: 'summary', renders: 1 },
    ],
  },
  {
    label: 'closing a gate',
    prepare: () => type('f_049', 'open'),
    run: () => type('f_049', ''),
    budget: [
      { component: 'field:f_049', renders: 1 },
      { component: 'gate:g_open', renders: 1 },
      { component: 'summary', renders: 1 },
    ],
  },
  {
    label: 'a host re-render with unchanged inputs',
    run: ({ view, counts }) => view.rerender(<Harness counts={counts} tick={1} />),
    // The provider re-derives its candidate, sees the same inputs and publishes no new context
    // value, so no consumer renders. A changed context object would render every reader here.
    budget: [],
  },
  {
    label: 'a host re-render after a value change',
    prepare: () => type('f_001', 'a'),
    run: ({ view, counts }) => view.rerender(<Harness counts={counts} tick={1} />),
    // A write retires the candidate the provider rendered. The next render re-derives one from
    // the same inputs and adopts the committed candidate's identity, so the context value is
    // still the object every consumer last read and no consumer renders.
    budget: [],
  },
];

describe('a 500-field form renders a keystroke only where the binding says', () => {
  it('mounts every control exactly once', () => {
    const { counts } = mount();
    const components = [...counts.keys()].sort();
    expect(components, `mount rendered ${String(counts.size)} components`).toEqual(
      EXPECTED_COMPONENTS,
    );
    const overRendered = [...counts].filter(([, renders]) => renders !== 1);
    expect(
      overRendered,
      `mount rendered a component more than once: ${JSON.stringify(overRendered)}`,
    ).toEqual([]);
  });

  it.each(CASES.map((entry) => [entry.label, entry] as const))('%s', (_label, entry) => {
    const mounted = mount();
    // The harness must have rendered the whole form: an unmounted reader would make every
    // interaction's budget pass by measuring nothing.
    expect(mounted.counts.size, 'the harness did not mount every reader').toBe(
      EXPECTED_COMPONENTS.length,
    );
    entry.prepare?.(mounted);
    const before = snapshot(mounted.counts);

    act(() => {
      entry.run(mounted);
    });

    expectBudget(entry.label, renderedSince(before, mounted.counts), entry.budget);
  });

  it('keeps every surviving row instance across an append and a remove', () => {
    const { counts } = mount();
    const before = new Map(serials);

    const highestBefore = nextSerial;
    act(() => {
      press('append-rows_a');
      press('remove-rows_a');
    });
    // The appended row was removed first, so every surviving row must still name the instance it
    // was mounted with; that is what a stable `key` buys.
    for (const rowKey of ROWS_A.slice(1)) {
      const serial = serials.get(`f_ra_value:${rowKey}`);
      expect(serial, `row ${rowKey} kept no serial`).toBeDefined();
      expect(serial, `row ${rowKey} remounted`).toBe(before.get(`f_ra_value:${rowKey}`));
    }
    // The rows of the other array were not touched at all, and neither was the array itself.
    for (const rowKey of ROWS_B) {
      expect(serials.get(`f_rb_value:${rowKey}`), `row ${rowKey} of the untouched array`).toBe(
        before.get(`f_rb_value:${rowKey}`),
      );
    }
    // The appended row is a new instance, and the list rendered for the structural change.
    expect(serials.get('f_ra_value:new-a'), 'the appended row mounted').toBeGreaterThan(
      highestBefore,
    );
    expect(counts.get('array:rows_a'), 'the list rendered for both operations').toBeGreaterThan(1);
    expect(ROWS_A.length).toBe(20);
    expect(ROWS_B.length).toBe(ROWS_PER_ARRAY);
  });
});
