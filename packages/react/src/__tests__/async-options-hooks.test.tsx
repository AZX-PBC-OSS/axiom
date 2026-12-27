// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { createRef, StrictMode } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCancellationPort } from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  CancellationPort,
  CompiledSchema,
  OptionItem,
  OptionPage,
  TimeslotValue,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  seededIdFactory,
  useAsyncOptions,
  useField,
  useFieldArray,
  useForm,
} from '@azx-pbc/axiom-react';
import type { AsyncOptionList, FormHandle, OptionRequest } from '@azx-pbc/axiom-react';
import {
  ADVANCED_ACCESS,
  ADVANCED_SCHEMA,
  ADVANCED_VALUES,
  advancedRows,
  SLOT,
} from './advanced-fixture.js';

afterEach(cleanup);

const CHOICE_ITEMS: Readonly<Record<string, readonly OptionItem[]>> = {
  a: [
    { value: 'a-first', labelKey: 'option.a' },
    { value: 'a-second', labelKey: 'option.b' },
  ],
  b: [
    { value: 'b-first', labelKey: 'option.a' },
    { value: 'b-second', labelKey: 'option.b' },
  ],
};

function page(items: readonly OptionItem[]): OptionPage {
  return { items, nextCursor: null };
}

interface PendingRowRequest {
  readonly signal: OptionRequest['signal'];
  readonly settle: () => void;
}

/** A row-choice source whose answers each test settles at the point it chooses. */
function pendingRowChoices(): {
  readonly requests: OptionRequest[];
  readonly pending: PendingRowRequest[];
  readonly source: Record<string, (request: OptionRequest) => Promise<OptionPage>>;
} {
  const requests: OptionRequest[] = [];
  const pending: PendingRowRequest[] = [];
  return {
    requests,
    pending,
    source: {
      s_row_choice: (request) => {
        requests.push(request);
        return new Promise<OptionPage>((resolve) => {
          pending.push({
            signal: request.signal,
            settle: () => {
              resolve(page(CHOICE_ITEMS['a'] ?? []));
            },
          });
        });
      },
    },
  };
}

interface Loaders {
  readonly requests: OptionRequest[];
  readonly sources: Record<string, (request: OptionRequest) => Promise<OptionPage>>;
}

function loaders(): Loaders {
  const requests: OptionRequest[] = [];
  return {
    requests,
    sources: {
      s_choice: (request) => {
        requests.push(request);
        return Promise.resolve(page(CHOICE_ITEMS[String(request.dependsOn['f_kind'])] ?? []));
      },
      s_row_choice: (request) => {
        requests.push(request);
        return Promise.resolve(page(CHOICE_ITEMS[String(request.dependsOn['f_row_kind'])] ?? []));
      },
      s_slots: (request) => {
        requests.push(request);
        return Promise.resolve(page([{ value: SLOT, labelKey: 'option.a' }]));
      },
    },
  };
}

interface ChoiceLog {
  readonly lists: Map<string, AsyncOptionList>;
  readonly writes: Map<
    string,
    (fieldId: string, value: WireValue, rowKey?: string | number) => void
  >;
  readonly batches: Map<string, FormHandle['batch']>;
  readonly moves: Map<string, (rowKey: string | number, toIndex: number) => void>;
}

function createLog(): ChoiceLog {
  return { lists: new Map(), writes: new Map(), batches: new Map(), moves: new Map() };
}

function ChoiceReader({
  fieldId,
  rowKey,
  log,
}: {
  readonly fieldId: string;
  readonly rowKey?: string | number;
  readonly log: ChoiceLog;
}): ReactElement {
  const list = useAsyncOptions(fieldId, rowKey);
  const field = useField(fieldId, rowKey);
  log.lists.set(bindingOf(fieldId, rowKey), list);
  return (
    <div>
      <span data-testid={`${fieldId}-items`}>
        {list.items.map((item) => String(item.value)).join(',')}
      </span>
      <span data-testid={`${fieldId}-loading`}>{list.loading ? 'loading' : 'idle'}</span>
      <span data-testid={`${fieldId}-more`}>{list.hasMore ? 'more' : 'end'}</span>
      <span data-testid={`${fieldId}-error`}>{list.error?.message ?? ''}</span>
      <span data-testid={`${fieldId}-value`}>{JSON.stringify(field.value)}</span>
      <span data-testid={`${fieldId}-invalid`}>
        {field.errors
          .map((error) => (error.kind === 'invalid-value' ? error.code : error.kind))
          .filter((kind) => kind === 'OPTION_NO_LONGER_ELIGIBLE')
          .join(',')}
      </span>
    </div>
  );
}

function Driver({ log }: { readonly log: ChoiceLog }): ReactElement {
  const form = useForm();
  log.writes.set('form', (fieldId, value, rowKey) => {
    form.setValue(fieldId, value, rowKey);
  });
  log.batches.set('form', form.batch);
  return <span />;
}

function RowOptions({ log }: { readonly log: ChoiceLog }): ReactElement {
  const array = useFieldArray('f_rows');
  log.moves.set('f_rows', array.moveRow);
  return (
    <>
      {array.rows.map((row) => (
        <ChoiceReader key={row.renderKey} fieldId="f_row_choice" rowKey={row.rowKey} log={log} />
      ))}
    </>
  );
}

function bindingOf(fieldId: string, rowKey: string | number | undefined): string {
  return rowKey === undefined ? fieldId : `${fieldId}@${String(rowKey)}`;
}

function write(log: ChoiceLog, fieldId: string, value: WireValue, rowKey?: string | number): void {
  const writer = log.writes.get('form');
  if (writer === undefined) throw new Error('the driver never rendered');
  writer(fieldId, value, rowKey);
}

function listOf(log: ChoiceLog, fieldId: string, rowKey?: string | number): AsyncOptionList {
  const list = log.lists.get(bindingOf(fieldId, rowKey));
  if (list === undefined) throw new Error(`${fieldId} never rendered`);
  return list;
}

function Harness({
  sources,
  log,
  fieldIds,
  row,
  cancellation,
}: {
  readonly sources: Loaders['sources'];
  readonly log: ChoiceLog;
  readonly fieldIds: readonly string[];
  readonly row?: { readonly fieldId: string; readonly rowKey: string };
  readonly cancellation?: () => CancellationPort;
}): ReactElement {
  return (
    <FormProvider
      compiled={ADVANCED_SCHEMA}
      initialValues={ADVANCED_VALUES}
      access={ADVANCED_ACCESS}
      optionSources={sources}
      {...(cancellation === undefined ? {} : { cancellation })}
    >
      <Driver log={log} />
      {fieldIds.map((fieldId) => (
        <ChoiceReader key={fieldId} fieldId={fieldId} log={log} />
      ))}
      {row === undefined ? null : (
        <ChoiceReader fieldId={row.fieldId} rowKey={row.rowKey} log={createLog()} />
      )}
    </FormProvider>
  );
}

function at(fieldId: string, suffix: string): string {
  return document.querySelector(`[data-testid="${fieldId}-${suffix}"]`)?.textContent ?? '';
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
  });
}

describe('a host-loaded option domain', () => {
  it('loads once at mount and once per dependency change', async () => {
    const source = loaders();
    const log = createLog();
    render(<Harness sources={source.sources} log={log} fieldIds={['f_choice']} />);
    await settle();
    expect(source.requests).toHaveLength(1);
    expect(at('f_choice', 'items')).toBe('a-first,a-second');
    expect(at('f_choice', 'more')).toBe('end');

    act(() => write(log, 'f_other', 'unrelated'));
    await settle();
    expect(source.requests).toHaveLength(1);

    act(() => write(log, 'f_kind', 'b'));
    await settle();
    expect(source.requests).toHaveLength(2);
    expect(source.requests[1]?.dependsOn).toEqual({ f_kind: 'b' });
    expect(at('f_choice', 'items')).toBe('b-first,b-second');
  });

  it('surfaces an ineligible selection without wiping the value', async () => {
    const source = loaders();
    const log = createLog();
    render(<Harness sources={source.sources} log={log} fieldIds={['f_choice']} />);
    await settle();
    act(() => write(log, 'f_choice', 'a-first'));
    await settle();
    expect(at('f_choice', 'value')).toBe('"a-first"');
    expect(at('f_choice', 'invalid')).toBe('');

    act(() => write(log, 'f_kind', 'b'));
    await settle();
    expect(at('f_choice', 'invalid')).toBe('OPTION_NO_LONGER_ELIGIBLE');
    expect(at('f_choice', 'value')).toBe('"a-first"');
  });

  it('resumes the page list after StrictMode replays effects', async () => {
    const source = loaders();
    const log = createLog();
    render(
      <StrictMode>
        <Harness sources={source.sources} log={log} fieldIds={['f_choice']} />
      </StrictMode>,
    );
    await settle();
    expect(source.requests).toHaveLength(1);
    expect(at('f_choice', 'items')).toBe('a-first,a-second');
  });

  it('offers a timeslot option set unchanged', async () => {
    const source = loaders();
    const log = createLog();
    render(<Harness sources={source.sources} log={log} fieldIds={['f_slot']} />);
    await settle();
    expect(listOf(log, 'f_slot').items).toHaveLength(1);
    expect(listOf(log, 'f_slot').items[0]?.value).toEqual(SLOT);
    expect(at('f_slot', 'invalid')).toBe('');
  });

  it('loads only the edited row across twenty pickers and none on a reorder', async () => {
    const source = loaders();
    const log = createLog();
    render(
      <FormProvider
        compiled={ADVANCED_SCHEMA}
        initialValues={ADVANCED_VALUES}
        access={ADVANCED_ACCESS}
        optionSources={source.sources}
      >
        <Driver log={log} />
        <RowOptions log={log} />
      </FormProvider>,
    );
    await settle();
    const rowRequests = () =>
      source.requests.filter((request) => request.fieldId === 'f_row_choice');
    expect(rowRequests()).toHaveLength(20);

    act(() => log.moves.get('f_rows')?.('r2', 0));
    await settle();
    expect(rowRequests()).toHaveLength(20);

    act(() => write(log, 'f_row_kind', 'b', 'r2'));
    await settle();
    expect(rowRequests()).toHaveLength(21);
    expect(rowRequests().filter((request) => request.rowKey === 'r2')).toHaveLength(2);
    expect(rowRequests().at(-1)?.dependsOn).toEqual({ f_row_kind: 'b' });
    expect(rowRequests().filter((request) => request.rowKey !== 'r2')).toHaveLength(19);
  });

  it('keys one row by its own identity, so no sibling is loaded', async () => {
    const source = loaders();
    const log = createLog();
    render(
      <Harness
        sources={source.sources}
        log={log}
        fieldIds={['f_choice']}
        row={{ fieldId: 'f_row_choice', rowKey: 'r2' }}
      />,
    );
    await settle();
    const rowRequests = source.requests.filter((request) => request.fieldId === 'f_row_choice');
    expect(rowRequests).toHaveLength(1);
    expect(rowRequests[0]?.rowKey).toBe('r2');
    expect(rowRequests[0]?.dependsOn).toEqual({ f_row_kind: 'a' });
  });

  it('aborts the request it made for the old key and reloads under the new one', async () => {
    const { requests, pending, source } = pendingRowChoices();
    /** The first two rows, each read at the address the list publishes for it. */
    function TwoRows({ log }: { readonly log: ChoiceLog }): ReactElement {
      const array = useFieldArray('f_rows');
      return (
        <>
          {array.rows.slice(0, 2).map((row) => (
            <ChoiceReader
              key={row.renderKey}
              fieldId="f_row_choice"
              rowKey={row.rowKey}
              log={log}
            />
          ))}
        </>
      );
    }
    const log = createLog();
    render(
      <FormProvider
        compiled={ADVANCED_SCHEMA}
        initialValues={ADVANCED_VALUES}
        access={ADVANCED_ACCESS}
        optionSources={source}
      >
        <Driver log={log} />
        <TwoRows log={log} />
      </FormProvider>,
    );
    await settle();
    expect(requests.map((request) => request.rowKey)).toEqual(['r0', 'r1']);

    act(() => write(log, 'f_row_id', 'renamed', 'r0'));
    await settle();

    // The row's option list is keyed by the row's committed address, so the edit answers it with
    // a request under the new key, cancels the one it can no longer answer, and leaves the other
    // row's list alone.
    expect(pending[0]?.signal.aborted).toBe(true);
    expect(requests.map((request) => request.rowKey)).toEqual(['r0', 'r1', 'renamed']);

    await act(async () => {
      pending[0]?.settle();
      for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
    });
    // The late answer is discarded: the renamed row's list still holds nothing.
    expect(listOf(log, 'f_row_choice', 'renamed').items).toEqual([]);
  });

  it('aborts the old row’s request when the same key is removed and appended in one batch', async () => {
    const { requests, pending, source } = pendingRowChoices();
    const log = createLog();
    render(
      <FormProvider
        compiled={ADVANCED_SCHEMA}
        initialValues={{ ...ADVANCED_VALUES, f_rows: advancedRows(2) }}
        access={ADVANCED_ACCESS}
        optionSources={source}
      >
        <Driver log={log} />
        <RowOptions log={log} />
      </FormProvider>,
    );
    await settle();
    const [originalRow] = advancedRows(1);
    const originalRequest = pending[0];
    if (originalRow === undefined || originalRequest === undefined) {
      throw new Error('the first row never requested its options');
    }

    const batch = log.batches.get('form');
    act(() => {
      batch?.([
        { kind: 'removeRow', fieldId: 'f_rows', rowKey: 'r0', origin: 'user' },
        { kind: 'append', fieldId: 'f_rows', value: originalRow, origin: 'user' },
      ]);
    });
    await settle();

    // The key spells the same address, but this is a new mounted row. Its predecessor's request
    // must not answer for it, and the new row asks its own question even though the basis matches.
    expect(originalRequest.signal.aborted).toBe(true);
    expect(requests.filter((request) => request.rowKey === 'r0')).toHaveLength(2);
    const replacementRequest = pending.at(-1);
    await act(async () => {
      originalRequest.settle();
      for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
    });
    expect(listOf(log, 'f_row_choice', 'r0').items).toEqual([]);

    await act(async () => {
      replacementRequest?.settle();
      for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
    });
    expect(listOf(log, 'f_row_choice', 'r0').items.map((item) => item.value)).toEqual([
      'a-first',
      'a-second',
    ]);
  });
});

describe('the resolved page’s metadata', () => {
  it('surfaces the response’s meta on the list and clears it when the basis moves', async () => {
    const source = loaders();
    const log = createLog();
    const zoneForKind = (kind: unknown): string =>
      kind === 'b' ? 'Europe/Paris' : 'America/New_York';
    const metaSource = {
      ...source.sources,
      s_choice: (request: OptionRequest) => {
        source.requests.push(request);
        return Promise.resolve({
          items: CHOICE_ITEMS[String(request.dependsOn['f_kind'])] ?? [],
          nextCursor: null,
          meta: { eventZone: zoneForKind(request.dependsOn['f_kind']) },
        });
      },
    };
    render(<Harness sources={metaSource} log={log} fieldIds={['f_choice']} />);
    await settle();

    expect(listOf(log, 'f_choice').meta).toEqual({ eventZone: 'America/New_York' });

    // The dependency edit drops the pages and the metadata that answered for them at once;
    // the new response's own metadata replaces it once it resolves.
    act(() => write(log, 'f_kind', 'b'));
    expect(listOf(log, 'f_choice').meta).toBeUndefined();
    await settle();
    expect(listOf(log, 'f_choice').meta).toEqual({ eventZone: 'Europe/Paris' });
    expect(listOf(log, 'f_choice').items.map((item) => String(item.value))).toEqual([
      'b-first',
      'b-second',
    ]);
  });
});

describe('the cancellation port', () => {
  it('creates one port per page list through the host factory', async () => {
    let created = 0;
    const factory = (): CancellationPort => {
      created += 1;
      return createCancellationPort();
    };
    const source = loaders();
    const log = createLog();
    render(
      <Harness sources={source.sources} log={log} fieldIds={['f_choice']} cancellation={factory} />,
    );
    await settle();
    expect(created).toBe(1);
    expect(at('f_choice', 'items')).toBe('a-first,a-second');
  });
});

describe('unmount', () => {
  it.each(['resolve', 'reject'] as const)(
    'cancels the outstanding request and reports no failure when it settles by %s',
    async (arm) => {
      const error = vi.spyOn(console, 'error');
      const signals: { signal: OptionRequest['signal'] }[] = [];
      const settleLate: (() => void)[] = [];
      const source = {
        s_choice: (request: OptionRequest) => {
          signals.push({ signal: request.signal });
          return new Promise<OptionPage>((resolve, reject) => {
            settleLate.push(
              arm === 'resolve'
                ? () => resolve(page(CHOICE_ITEMS['a'] ?? []))
                : () => reject(new Error('late failure')),
            );
          });
        },
      };
      const log = createLog();
      const view = render(<Harness sources={source} log={log} fieldIds={['f_choice']} />);
      await settle();
      expect(signals).toHaveLength(1);

      view.unmount();
      expect(signals[0]?.signal.aborted).toBe(true);
      await act(async () => {
        settleLate[0]?.();
        for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
      });

      expect(error).not.toHaveBeenCalled();
      expect(listOf(log, 'f_choice').items).toEqual([]);
      expect(listOf(log, 'f_choice').error).toBeUndefined();
    },
  );
});

const COMPLETENESS_SCHEMA: CompiledSchema = {
  schemaId: 'react_option_domain_completeness',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_slot',
      primitive: 'timeslot',
      control: 'timeslot',
      optionSource: { kind: 'host', sourceId: 's_slots' },
    },
    {
      fieldId: 'f_choice',
      primitive: 'string',
      control: 'select',
      optionSource: { kind: 'host', sourceId: 's_choice' },
    },
  ],
};

const COMPLETENESS_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_slot', access: 'read_write' },
  { fieldId: 'f_choice', access: 'read_write' },
];

function clockAt(minutes: number): string {
  const hours = String(Math.floor(minutes / 60)).padStart(2, '0');
  const remainder = String(minutes % 60).padStart(2, '0');
  return `${hours}:${remainder}`;
}

function timeslotAt(index: number): TimeslotValue {
  const start = 9 * 60 + index;
  return {
    slotId: `slot-${String(index)}`,
    localDate: '2026-03-01',
    start: `2026-03-01T${clockAt(start)}:00.000Z`,
    end: `2026-03-01T${clockAt(start + 1)}:00.000Z`,
  };
}

function timeslotOption(index: number): OptionItem {
  return { value: timeslotAt(index), labelKey: '' };
}

function mountCompletenessForm(
  fieldId: 'f_slot' | 'f_choice',
  initialValues: Readonly<Record<string, WireValue>>,
  optionSources: Readonly<Record<string, (request: OptionRequest) => Promise<OptionPage>>>,
  pageSize?: number,
): {
  readonly handle: () => FormHandle;
  readonly latest: () => AsyncOptionList;
} {
  const lists: AsyncOptionList[] = [];
  const handleRef = createRef<FormHandle>();
  function OptionListReader(): ReactElement {
    lists.push(useAsyncOptions(fieldId, undefined, pageSize));
    return <span />;
  }
  render(
    <FormProvider
      compiled={COMPLETENESS_SCHEMA}
      initialValues={initialValues}
      access={COMPLETENESS_ACCESS}
      optionSources={optionSources}
      handleRef={handleRef}
    >
      <OptionListReader />
    </FormProvider>,
  );
  return {
    handle: () => {
      const handle = handleRef.current;
      if (handle === null) throw new Error('the provider exposed no handle');
      return handle;
    },
    latest: () => {
      const list = lists.at(-1);
      if (list === undefined) throw new Error('the option picker never rendered');
      return list;
    },
  };
}

describe('option-domain completeness through the provider', () => {
  it('keeps a reopened selection on a later page eligible until the unfiltered domain completes', async () => {
    const offers = Array.from({ length: 64 }, (_, index) => timeslotOption(index));
    const selected = offers[63]?.value;
    if (selected === undefined) throw new Error('expected 64 offered timeslots');
    const requests: OptionRequest[] = [];
    const form = mountCompletenessForm(
      'f_slot',
      { f_slot: selected },
      {
        s_slots: (request) => {
          requests.push(request);
          const offset = request.cursor === null ? 0 : Number(request.cursor);
          const end = offset + request.pageSize;
          const items = offers.slice(offset, end);
          return Promise.resolve({
            items,
            nextCursor: end < offers.length ? String(end) : null,
          });
        },
      },
    );
    await settle();

    expect(requests).toHaveLength(1);
    expect(requests[0]?.pageSize).toBe(50);
    const afterFirst = form.latest();
    expect(afterFirst.items).toHaveLength(50);
    expect(afterFirst.hasMore).toBe(true);
    expect(afterFirst.domainComplete).toBe(false);
    const firstHandle = form.handle();
    expect(firstHandle.getState().verdict).toBe('SUBMIT');
    expect(firstHandle.getState().blockers).toEqual([]);
    expect(firstHandle.getState().errors).toEqual([]);
    expect(firstHandle.getField('f_slot').invalidValue).toBeUndefined();
    expect(firstHandle.getField('f_slot').value).toEqual({ kind: 'value', value: selected });

    act(() => {
      form.latest().loadMore();
    });
    await settle();

    expect(requests).toHaveLength(2);
    expect(requests[1]?.cursor).toBe('50');
    const afterSecond = form.latest();
    expect(afterSecond.items).toHaveLength(64);
    expect(afterSecond.hasMore).toBe(false);
    expect(afterSecond.domainComplete).toBe(true);
    const secondHandle = form.handle();
    expect(secondHandle.getState().verdict).toBe('SUBMIT');
    expect(secondHandle.getState().blockers).toEqual([]);
    expect(secondHandle.getState().errors).toEqual([]);
    expect(secondHandle.getField('f_slot').invalidValue).toBeUndefined();
    expect(secondHandle.getField('f_slot').value).toEqual({ kind: 'value', value: selected });
  });

  it.each([
    ['adds an item', [timeslotOption(1)]],
    ['adds no items', []],
  ] as const)(
    'blocks an absent held slot only when the unfiltered domain completes and the final page %s',
    async (_name, finalItems) => {
      const held = timeslotAt(9);
      const pages: readonly OptionPage[] = [
        { items: [timeslotOption(0)], nextCursor: 'p2' },
        { items: finalItems, nextCursor: null },
      ];
      let call = 0;
      const form = mountCompletenessForm(
        'f_slot',
        { f_slot: held },
        {
          s_slots: () => {
            const page = pages[call];
            call += 1;
            return Promise.resolve(page ?? { items: [], nextCursor: null });
          },
        },
        1,
      );
      await settle();

      expect(form.latest().domainComplete).toBe(false);
      expect(form.latest().hasMore).toBe(true);
      const firstSummary = form.handle().getState();
      expect(firstSummary.verdict).toBe('SUBMIT');
      expect(firstSummary.blockers).toEqual([]);
      expect(firstSummary.errors).toEqual([]);
      expect(form.handle().getField('f_slot').invalidValue).toBeUndefined();

      act(() => {
        form.latest().loadMore();
      });
      await settle();

      expect(form.latest().domainComplete).toBe(true);
      expect(form.latest().hasMore).toBe(false);
      const completeSummary = form.handle().getState();
      expect(completeSummary.verdict).toBe('BLOCKED');
      expect(completeSummary.blockers.some((blocker) => blocker.kind === 'invalidOption')).toBe(
        true,
      );
      expect(
        completeSummary.errors.some(
          (error) => error.kind === 'invalid-value' && error.code === 'OPTION_NO_LONGER_ELIGIBLE',
        ),
      ).toBe(true);
      expect(form.handle().getField('f_slot').invalidValue).toEqual(held);
    },
  );

  it('keeps an absent held slot eligible after a mid-pagination load failure', async () => {
    let calls = 0;
    const form = mountCompletenessForm(
      'f_slot',
      { f_slot: timeslotAt(9) },
      {
        s_slots: () => {
          calls += 1;
          return calls === 1
            ? Promise.resolve({ items: [timeslotOption(0)], nextCursor: 'p2' })
            : Promise.reject(new Error('availability unavailable'));
        },
      },
      1,
    );
    await settle();
    expect(form.latest().hasMore).toBe(true);
    expect(form.latest().domainComplete).toBe(false);

    act(() => {
      form.latest().loadMore();
    });
    await settle();

    expect(form.latest().error?.message).toBe('availability unavailable');
    expect(form.latest().hasMore).toBe(false);
    expect(form.latest().domainComplete).toBe(false);
    const summary = form.handle().getState();
    expect(summary.verdict).toBe('SUBMIT');
    expect(summary.blockers).toEqual([]);
    expect(summary.errors).toEqual([]);
  });

  it('keeps an explicitly incomplete terminal page incomplete and submittable', async () => {
    const form = mountCompletenessForm(
      'f_slot',
      { f_slot: timeslotAt(9) },
      {
        s_slots: () =>
          Promise.resolve({
            items: [timeslotOption(0)],
            nextCursor: null,
            domainComplete: false,
          }),
      },
    );
    await settle();

    expect(form.latest().resolved).toBe(true);
    expect(form.latest().hasMore).toBe(false);
    expect(form.latest().domainComplete).toBe(false);
    const summary = form.handle().getState();
    expect(summary.verdict).toBe('SUBMIT');
    expect(summary.blockers).toEqual([]);
    expect(summary.errors).toEqual([]);
    expect(form.handle().getField('f_slot').invalidValue).toBeUndefined();
  });

  it('still blocks a loaded unavailable coded item while the domain is incomplete', async () => {
    const form = mountCompletenessForm(
      'f_choice',
      { f_choice: 'taken' },
      {
        s_choice: () =>
          Promise.resolve({
            items: [
              {
                value: 'taken',
                labelKey: 'option.a',
                available: false,
                unavailableMessageKey: 'option.unavailable',
              },
            ],
            nextCursor: 'next',
          }),
      },
      1,
    );
    await settle();

    expect(form.latest().domainComplete).toBe(false);
    expect(form.latest().hasMore).toBe(true);
    const summary = form.handle().getState();
    expect(summary.verdict).toBe('BLOCKED');
    expect(summary.blockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_choice',
        code: 'taken',
        messageKey: 'option.unavailable',
      },
    ]);
    expect(form.handle().getField('f_choice').unavailableOptions).toEqual([
      { code: 'taken', state: 'unavailable', messageKey: 'option.unavailable' },
    ]);
    expect(form.handle().getField('f_choice').invalidValue).toBeUndefined();
  });

  it('blocks an omitted held slot when a reload returns a complete single page', async () => {
    let includeHeld = true;
    const held = timeslotAt(9);
    const form = mountCompletenessForm(
      'f_slot',
      { f_slot: held },
      {
        s_slots: () =>
          Promise.resolve({
            items: includeHeld ? [timeslotOption(0), timeslotOption(9)] : [timeslotOption(0)],
            nextCursor: null,
          }),
      },
    );
    await settle();
    expect(form.latest().domainComplete).toBe(true);
    expect(form.handle().getState().verdict).toBe('SUBMIT');

    includeHeld = false;
    act(() => {
      form.latest().reload();
    });
    await settle();

    expect(form.latest().domainComplete).toBe(true);
    const summary = form.handle().getState();
    expect(summary.verdict).toBe('BLOCKED');
    expect(summary.blockers.some((blocker) => blocker.kind === 'invalidOption')).toBe(true);
    expect(
      summary.errors.some(
        (error) => error.kind === 'invalid-value' && error.code === 'OPTION_NO_LONGER_ELIGIBLE',
      ),
    ).toBe(true);
    expect(form.handle().getField('f_slot').invalidValue).toEqual(held);
  });
});

/** The ranking form `[MODEL-3.1.8]` names: one field's domain is another field's recorded array. */
const RANKING_SCHEMA: CompiledSchema = {
  schemaId: 'react_ranking_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_cheeses',
      primitive: 'array',
      control: 'multiselect',
      items: { primitive: 'string' },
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

const RANKING_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_cheeses', access: 'read_write' },
  { fieldId: 'f_ranked', access: 'read_write' },
];

describe('a field option source through the provider', () => {
  it('surfaces the refusal the derivation states, with the selection intact', () => {
    function Ranked(): ReactElement {
      const field = useField('f_ranked');
      return (
        <span data-testid="ranked">
          {JSON.stringify(field.value)}:
          {field.errors
            .map((error) => (error.kind === 'invalid-value' ? error.code : error.kind))
            .join(',')}
        </span>
      );
    }

    render(
      <FormProvider
        compiled={RANKING_SCHEMA}
        initialValues={{ f_cheeses: ['cheddar'], f_ranked: 'brie' }}
        access={RANKING_ACCESS}
        idFactory={seededIdFactory('cheeses')}
      >
        <Ranked />
      </FormProvider>,
    );
    expect(document.querySelector('[data-testid="ranked"]')?.textContent).toBe(
      '"brie":OPTION_NO_LONGER_ELIGIBLE',
    );
  });
});

describe('the option controls’ lifecycle', () => {
  it('hands every render one stable controls identity that stays live', async () => {
    const source = loaders();
    const seen: AsyncOptionList[] = [];
    function OptionReader(): ReactElement {
      const list = useAsyncOptions('f_choice');
      seen.push(list);
      return <span />;
    }
    render(
      <FormProvider
        compiled={ADVANCED_SCHEMA}
        initialValues={ADVANCED_VALUES}
        access={ADVANCED_ACCESS}
        optionSources={source.sources}
      >
        <OptionReader />
      </FormProvider>,
    );
    await settle();
    expect(seen.length).toBeGreaterThan(1);
    const live = seen.at(-1);
    if (live === undefined) throw new Error('the picker never rendered');
    // One identity from the first paint onward: no render creates controls into the store.
    for (const list of seen) {
      expect(list.loadMore).toBe(live.loadMore);
      expect(list.reload).toBe(live.reload);
    }
    // And that identity stays live: a reload starts a new request, while a load-more past
    // the end asks the host for nothing.
    const requests = source.requests.length;
    act(() => live.reload());
    await settle();
    expect(source.requests.length).toBe(requests + 1);
    act(() => live.loadMore());
    await settle();
    expect(source.requests.length).toBe(requests + 1);
    const settled = seen.at(-1);
    if (settled === undefined) throw new Error('the picker never re-rendered');
    expect(settled.loadMore).toBe(live.loadMore);
    expect(settled.reload).toBe(live.reload);
  });
});
