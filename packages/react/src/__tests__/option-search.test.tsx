// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OptionItem, OptionPage, WireValue } from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  useAsyncOptions,
  useField,
  useForm,
  useFormState,
} from '@azx-pbc/axiom-react';
import type { AsyncOptionList, OptionRequest, QueryDefer } from '@azx-pbc/axiom-react';
import { ADVANCED_ACCESS, ADVANCED_SCHEMA, ADVANCED_VALUES } from './advanced-fixture.js';

/**
 * The search a host-loaded domain is asked for, driven through the real provider and the real
 * hook: one request per settled query, an edit that drops the page in flight, a page of the
 * current query, the code-point bound, and a held value the search cannot make ineligible.
 */

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// The debounce is the one fact here the wall clock owns, so the clock is the test's.
beforeEach(() => {
  vi.useFakeTimers();
});

/**
 * A catalog the loader searches: an item matches when its label contains the query, so the page a
 * request answers is decided by the text the request carries rather than by the test's memory of
 * it.
 */
const CATALOG: readonly OptionItem[] = [
  { value: 'anvil', labelKey: 'option.a' },
  { value: 'bolt', labelKey: 'option.b' },
  { value: 'boiler', labelKey: 'option.c' },
  { value: 'cable', labelKey: 'option.d' },
];

interface Source {
  readonly requests: OptionRequest[];
  readonly load: (request: OptionRequest) => Promise<OptionPage>;
}

/** One source that pages whatever the request's text and dependencies select. */
function sourceOf(pageOf: (request: OptionRequest) => readonly OptionItem[] = matching): Source {
  const requests: OptionRequest[] = [];
  return {
    requests,
    load: (request) => {
      requests.push(request);
      const matches = pageOf(request);
      const from = request.cursor === null ? 0 : Number(request.cursor);
      const items = matches.slice(from, from + request.pageSize);
      const next = from + items.length;
      return Promise.resolve({ items, nextCursor: next >= matches.length ? null : String(next) });
    },
  };
}

/** The catalog entries whose value contains the query, which is what a search answers. */
function matching(request: OptionRequest): readonly OptionItem[] {
  return CATALOG.filter((item) =>
    String(item.value).toLowerCase().includes(request.query.toLowerCase()),
  );
}

/** A source that offers the catalog only while `f_kind` holds `a`, and nothing otherwise. */
function catalogForKind(request: OptionRequest): readonly OptionItem[] {
  return request.dependsOn['f_kind'] === 'a' ? matching(request) : [];
}

/** The host's timer, as a browser states it: the test's fake clock is what advances it. */
const deferWithTheTestClock: QueryDefer = (callback, delayMs) => {
  const handle = setTimeout(callback, delayMs);
  return (): void => {
    clearTimeout(handle);
  };
};

interface SearchRecorder {
  readonly source: Source;
  readonly lists: AsyncOptionList[];
  readonly invalid: string[];
  readonly verdicts: string[];
  readonly writes: ((fieldId: string, value: WireValue) => void)[];
}

function createRecorder(source: Source = sourceOf()): SearchRecorder {
  return { source, lists: [], invalid: [], verdicts: [], writes: [] };
}

function Picker({
  recorder,
  pageSize,
}: {
  readonly recorder: SearchRecorder;
  readonly pageSize?: number;
}): ReactElement {
  const list = useAsyncOptions('f_choice', undefined, pageSize);
  const field = useField('f_choice');
  const summary = useFormState();
  recorder.lists.push(list);
  recorder.invalid.push(
    field.errors
      .filter((error) => error.kind === 'invalid-value')
      .map((error) => (error.kind === 'invalid-value' ? error.code : ''))
      .join(','),
  );
  recorder.verdicts.push(summary.verdict);
  return (
    <span data-testid="items" data-offered={list.offered.length}>
      {list.items.map((item) => String(item.value)).join(',')}
    </span>
  );
}

function Driver({ recorder }: { readonly recorder: SearchRecorder }): ReactElement {
  const form = useForm();
  recorder.writes.push((fieldId, value) => {
    form.setValue(fieldId, value);
  });
  return <span />;
}

function Harness({
  recorder,
  pageSize,
  defer = deferWithTheTestClock,
}: {
  readonly recorder: SearchRecorder;
  readonly pageSize?: number;
  readonly defer?: QueryDefer | null;
}): ReactElement {
  return (
    <FormProvider
      compiled={ADVANCED_SCHEMA}
      initialValues={ADVANCED_VALUES}
      access={ADVANCED_ACCESS}
      optionSources={{ s_choice: recorder.source.load }}
      {...(defer === null ? {} : { defer })}
    >
      <Driver recorder={recorder} />
      <Picker recorder={recorder} {...(pageSize === undefined ? {} : { pageSize })} />
    </FormProvider>
  );
}

function latest(recorder: SearchRecorder): AsyncOptionList {
  const list = recorder.lists.at(-1);
  if (list === undefined) throw new Error('the picker never rendered');
  return list;
}

function writeOf(recorder: SearchRecorder): (fieldId: string, value: WireValue) => void {
  const write = recorder.writes.at(0);
  if (write === undefined) throw new Error('the driver never rendered');
  return write;
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
  });
}

/** Runs the debounce out: the loader is asked only once the reader has stopped typing. */
async function waitOutDebounce(): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(250);
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
  });
}

/** Publishes text the way a control does, inside the act an event handler runs in. */
async function editTo(recorder: SearchRecorder, text: string): Promise<void> {
  await act(async () => {
    latest(recorder).search(text);
  });
}

describe('a searched host domain', () => {
  it('refuses a search without a host timer instead of loading on every edit', async () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} defer={null} />);
    await settle();

    expect(() => latest(recorder).search('bo')).toThrow(/defer/u);
    await waitOutDebounce();
    expect(recorder.source.requests.map((request) => request.query)).toEqual(['']);
  });

  it('asks the loader once for a settled query, and not again for an edit that only adds spaces', async () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} />);
    await settle();
    expect(recorder.source.requests.map((request) => request.query)).toEqual(['']);

    await editTo(recorder, 'b');
    await editTo(recorder, 'bo');
    // The second distinct edit supersedes the first wait, so only the final text settles into a
    // loader call; the intermediate query never reaches the source.
    expect(recorder.source.requests).toHaveLength(1);
    await waitOutDebounce();
    expect(recorder.source.requests.map((request) => request.query)).toEqual(['', 'bo']);
    expect(latest(recorder).items.map((item) => item.value)).toEqual(['bolt', 'boiler']);

    // The surrounding whitespace trims to the query already asked, so the reader's pause costs
    // no request and no repaint.
    await editTo(recorder, '  bo  ');
    await waitOutDebounce();
    expect(recorder.source.requests).toHaveLength(2);
    expect(latest(recorder).items.map((item) => item.value)).toEqual(['bolt', 'boiler']);
  });

  it('drops the page in flight at the edit, so its answer never paints', async () => {
    const resolvers: ((page: OptionPage) => void)[] = [];
    const requests: OptionRequest[] = [];
    const recorder = createRecorder({
      requests,
      load: (request) => {
        requests.push(request);
        return new Promise<OptionPage>((resolve) => {
          resolvers.push(resolve);
        });
      },
    });
    render(<Harness recorder={recorder} />);
    await settle();
    expect(requests).toHaveLength(1);

    await editTo(recorder, 'bo');
    // The request for the previous query is cancelled at the edit, before the debounce elapses.
    expect(requests[0]?.signal.aborted).toBe(true);
    expect(latest(recorder).items).toEqual([]);
    expect(latest(recorder).loading).toBe(true);

    resolvers[0]?.({ items: CATALOG, nextCursor: null });
    await settle();
    expect(latest(recorder).items).toEqual([]);

    await waitOutDebounce();
    expect(requests).toHaveLength(2);
    expect(requests[1]?.query).toBe('bo');
    resolvers[1]?.({ items: CATALOG.slice(0, 1), nextCursor: null });
    await settle();
    expect(latest(recorder).items.map((item) => item.value)).toEqual(['anvil']);
  });

  it('asks the next page of the current query and appends it to that query’s pages', async () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} pageSize={1} />);
    await settle();
    await editTo(recorder, 'bo');
    await waitOutDebounce();
    await settle();
    expect(latest(recorder).items.map((item) => item.value)).toEqual(['bolt']);
    expect(latest(recorder).hasMore).toBe(true);

    latest(recorder).loadMore();
    await settle();
    expect(recorder.source.requests.map((request) => [request.query, request.cursor])).toEqual([
      ['', null],
      ['bo', null],
      ['bo', '1'],
    ]);
    expect(latest(recorder).items.map((item) => item.value)).toEqual(['bolt', 'boiler']);
  });

  it('caps the text at 200 code points, an astral character costing one', async () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} />);
    await settle();
    await editTo(recorder, `${'😀'.repeat(199)}ab`);
    await waitOutDebounce();
    const query = recorder.source.requests.at(-1)?.query ?? '';
    // 201 code points became 200: the bound counts code points, so the emoji each cost one and
    // the text past the bound is gone rather than halved into a lone surrogate.
    expect(Array.from(query)).toHaveLength(200);
    expect(query).toBe(`${'😀'.repeat(199)}a`);
  });

  it('keeps the held value eligible across a query and leaves readiness alone', async () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} />);
    await settle();
    act(() => writeOf(recorder)('f_choice', 'anvil'));
    await settle();
    expect(recorder.invalid.at(-1)).toBe('');
    const verdict = recorder.verdicts.at(-1);

    await editTo(recorder, 'bo');
    await waitOutDebounce();
    await settle();

    // The page the query paints offers nothing the record holds, and that is not a refusal: the
    // source still offers the value, and only the painted window moved.
    expect(latest(recorder).items.map((item) => item.value)).toEqual(['bolt', 'boiler']);
    expect(latest(recorder).offered.map((item) => item.value)).toEqual([
      'anvil',
      'bolt',
      'boiler',
      'cable',
    ]);
    expect(recorder.invalid.at(-1)).toBe('');
    expect(recorder.verdicts.at(-1)).toBe(verdict);

    // A declared dependency is a different domain, and the value it no longer offers is refused.
    act(() => writeOf(recorder)('f_kind', 'b'));
    await settle();
    expect(recorder.source.requests.at(-1)?.dependsOn).toEqual({ f_kind: 'b' });
  });

  it('keeps an answered empty domain answered while a search is in flight', async () => {
    // A source that answers nothing at all: the held value is refused, and a search must not
    // withdraw that refusal for as long as the reader is typing.
    const recorder = createRecorder(sourceOf(() => []));
    render(<Harness recorder={recorder} />);
    await settle();
    act(() => writeOf(recorder)('f_choice', 'anvil'));
    await settle();
    expect(recorder.invalid.at(-1)).toBe('OPTION_NO_LONGER_ELIGIBLE');

    await editTo(recorder, 'bo');
    expect(recorder.invalid.at(-1)).toBe('OPTION_NO_LONGER_ELIGIBLE');
    await waitOutDebounce();
    await settle();
    expect(recorder.invalid.at(-1)).toBe('OPTION_NO_LONGER_ELIGIBLE');
    expect(latest(recorder).offered).toEqual([]);
  });

  it('releases a pending query timer on unmount without asking the loader', async () => {
    let releases = 0;
    const defer: QueryDefer = (callback, delayMs) => {
      const release = deferWithTheTestClock(callback, delayMs);
      return (): void => {
        releases += 1;
        release();
      };
    };
    const recorder = createRecorder();
    const view = render(<Harness recorder={recorder} defer={defer} />);
    await settle();
    await editTo(recorder, 'bo');
    expect(latest(recorder).loading).toBe(true);

    view.unmount();
    await waitOutDebounce();

    expect(releases).toBe(1);
    expect(recorder.source.requests.map((request) => request.query)).toEqual(['']);
  });

  it('drops the old basis evidence when a dependency moves during the debounce', async () => {
    const recorder = createRecorder(sourceOf(catalogForKind));
    render(<Harness recorder={recorder} />);
    await settle();
    act(() => writeOf(recorder)('f_choice', 'anvil'));
    await settle();
    expect(recorder.invalid.at(-1)).toBe('');

    await editTo(recorder, 'bo');
    expect(latest(recorder).loading).toBe(true);
    act(() => writeOf(recorder)('f_kind', 'b'));
    await settle();
    await waitOutDebounce();
    await settle();

    // The request answers the new dependency and the settled query together. Nothing the old
    // dependency offered may survive into that answer, or the held value stays eligible forever.
    expect(recorder.source.requests).toHaveLength(2);
    expect(recorder.source.requests.at(-1)).toMatchObject({
      dependsOn: { f_kind: 'b' },
      query: 'bo',
    });
    expect(latest(recorder).offered).toEqual([]);
    expect(latest(recorder).domainComplete).toBe(false);
    expect(recorder.invalid.at(-1)).toBe('');

    await editTo(recorder, '');
    await waitOutDebounce();
    await settle();
    expect(recorder.source.requests.at(-1)).toMatchObject({
      dependsOn: { f_kind: 'b' },
      query: '',
    });
    expect(latest(recorder).domainComplete).toBe(true);
    expect(recorder.invalid.at(-1)).toBe('OPTION_NO_LONGER_ELIGIBLE');
  });

  it('refuses a held value a moved dependency no longer offers once the unfiltered query answers', async () => {
    const recorder = createRecorder(sourceOf(catalogForKind));
    render(<Harness recorder={recorder} />);
    await settle();
    act(() => writeOf(recorder)('f_choice', 'anvil'));
    await settle();
    await editTo(recorder, 'bo');
    await waitOutDebounce();
    await settle();
    // The query alone left the value eligible: the source still offers it.
    expect(recorder.invalid.at(-1)).toBe('');

    // The dependency move resets the basis and answers the filtered query with nothing, which
    // proves no completeness on its own: the held value stays eligible until the unfiltered
    // query answers a complete empty domain.
    act(() => writeOf(recorder)('f_kind', 'b'));
    await settle();
    expect(recorder.source.requests.at(-1)?.dependsOn).toEqual({ f_kind: 'b' });
    expect(latest(recorder).domainComplete).toBe(false);
    expect(recorder.invalid.at(-1)).toBe('');

    await editTo(recorder, '');
    await waitOutDebounce();
    await settle();
    expect(latest(recorder).domainComplete).toBe(true);
    expect(recorder.invalid.at(-1)).toBe('OPTION_NO_LONGER_ELIGIBLE');
  });

  it('never promotes completeness from a filtered terminal page', async () => {
    const requests: OptionRequest[] = [];
    const recorder = createRecorder({
      requests,
      load: (request) => {
        requests.push(request);
        return Promise.resolve(
          request.query === ''
            ? { items: [{ value: 'anvil', labelKey: 'option.a' }], nextCursor: 'next' }
            : { items: [{ value: 'bolt', labelKey: 'option.b' }], nextCursor: null },
        );
      },
    });
    render(<Harness recorder={recorder} />);
    await settle();
    act(() => writeOf(recorder)('f_choice', 'ghost'));
    await settle();
    expect(latest(recorder).domainComplete).toBe(false);
    expect(recorder.invalid.at(-1)).toBe('');

    await editTo(recorder, 'bo');
    await waitOutDebounce();
    await settle();
    expect(requests.at(-1)).toMatchObject({ query: 'bo', cursor: null });
    expect(latest(recorder).items.map((item) => item.value)).toEqual(['bolt']);
    expect(latest(recorder).hasMore).toBe(false);
    expect(latest(recorder).domainComplete).toBe(false);
    expect(recorder.invalid.at(-1)).toBe('');
  });

  it('promotes completeness and refuses an omitted held value when clearing a search resolves the unfiltered terminal page', async () => {
    let unfilteredCalls = 0;
    const requests: OptionRequest[] = [];
    const recorder = createRecorder({
      requests,
      load: (request) => {
        requests.push(request);
        if (request.query === '') {
          unfilteredCalls += 1;
          return Promise.resolve(
            unfilteredCalls === 1
              ? { items: [{ value: 'anvil', labelKey: 'option.a' }], nextCursor: 'next' }
              : { items: [{ value: 'anvil', labelKey: 'option.a' }], nextCursor: null },
          );
        }
        return Promise.resolve({
          items: [{ value: 'bolt', labelKey: 'option.b' }],
          nextCursor: null,
        });
      },
    });
    render(<Harness recorder={recorder} />);
    await settle();
    act(() => writeOf(recorder)('f_choice', 'ghost'));
    await settle();
    expect(latest(recorder).domainComplete).toBe(false);
    expect(recorder.invalid.at(-1)).toBe('');

    await editTo(recorder, 'bo');
    await waitOutDebounce();
    await settle();
    expect(latest(recorder).domainComplete).toBe(false);
    expect(recorder.invalid.at(-1)).toBe('');

    await editTo(recorder, '');
    await waitOutDebounce();
    await settle();
    expect(requests.at(-1)).toMatchObject({ query: '', cursor: null });
    expect(latest(recorder).domainComplete).toBe(true);
    expect(recorder.invalid.at(-1)).toBe('OPTION_NO_LONGER_ELIGIBLE');
  });

  it('promotes completeness when a filtered page explicitly states the whole domain', async () => {
    const requests: OptionRequest[] = [];
    const recorder = createRecorder({
      requests,
      load: (request) => {
        requests.push(request);
        if (request.query === '') {
          return Promise.resolve({
            items: [{ value: 'anvil', labelKey: 'option.a' }],
            nextCursor: 'next',
          });
        }
        return Promise.resolve({
          items: [{ value: 'bolt', labelKey: 'option.b' }],
          nextCursor: null,
          domainComplete: true,
        });
      },
    });
    render(<Harness recorder={recorder} />);
    await settle();
    act(() => writeOf(recorder)('f_choice', 'ghost'));
    await settle();
    expect(latest(recorder).domainComplete).toBe(false);
    expect(recorder.invalid.at(-1)).toBe('');

    await editTo(recorder, 'bo');
    await waitOutDebounce();
    await settle();
    expect(latest(recorder).domainComplete).toBe(true);
    expect(recorder.invalid.at(-1)).toBe('OPTION_NO_LONGER_ELIGIBLE');
  });

  it('normalizes a whitespace-only search to the empty query and treats whitespace-equivalent edits as no-ops', async () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} />);
    await settle();
    expect(recorder.source.requests.map((request) => request.query)).toEqual(['']);

    await editTo(recorder, '   ');
    await waitOutDebounce();
    await settle();
    expect(recorder.source.requests).toHaveLength(1);
    expect(latest(recorder).loading).toBe(false);

    await editTo(recorder, 'bo');
    await waitOutDebounce();
    await settle();
    expect(recorder.source.requests.map((request) => request.query)).toEqual(['', 'bo']);

    await editTo(recorder, ' bo   ');
    await waitOutDebounce();
    await settle();
    expect(recorder.source.requests).toHaveLength(2);

    await editTo(recorder, '   ');
    await waitOutDebounce();
    await settle();
    expect(recorder.source.requests).toHaveLength(3);
    expect(recorder.source.requests.at(-1)?.query).toBe('');
  });

  it('never refuses a held value when a search supersedes an unresolved initial load', async () => {
    const requests: OptionRequest[] = [];
    const resolvers: ((page: OptionPage) => void)[] = [];
    const recorder = createRecorder({
      requests,
      load: (request) => {
        requests.push(request);
        return new Promise<OptionPage>((resolve) => {
          resolvers.push(resolve);
        });
      },
    });
    render(<Harness recorder={recorder} />);
    await settle();
    expect(requests).toHaveLength(1);
    act(() => writeOf(recorder)('f_choice', 'ghost'));
    await settle();
    expect(recorder.invalid.at(-1)).toBe('');

    await editTo(recorder, 'bo');
    expect(recorder.invalid.at(-1)).toBe('');
    await waitOutDebounce();
    expect(requests).toHaveLength(2);
    expect(requests[1]?.query).toBe('bo');

    resolvers[0]?.({ items: [], nextCursor: null });
    await settle();
    expect(recorder.invalid.at(-1)).toBe('');

    resolvers[1]?.({ items: [{ value: 'bolt', labelKey: 'option.b' }], nextCursor: null });
    await settle();
    expect(latest(recorder).domainComplete).toBe(false);
    expect(latest(recorder).hasMore).toBe(false);
    expect(recorder.invalid.at(-1)).toBe('');
  });

  it.each([
    [
      'an unfiltered nonterminal page',
      { items: [{ value: 'cable', labelKey: 'option.d' }], nextCursor: 'next' },
    ],
    [
      'an explicitly incomplete terminal page',
      {
        items: [{ value: 'cable', labelKey: 'option.d' }],
        nextCursor: null,
        domainComplete: false,
      },
    ],
  ] as const)(
    'preserves completeness when clearing a search resolves %s',
    async (_name, clearedPage) => {
      let unfilteredCalls = 0;
      const requests: OptionRequest[] = [];
      const recorder = createRecorder({
        requests,
        load: (request) => {
          requests.push(request);
          if (request.dependsOn['f_kind'] === 'b') {
            return Promise.resolve({
              items: [{ value: 'fresh', labelKey: 'option.a' }],
              nextCursor: 'next',
            });
          }
          if (request.query !== '') {
            return Promise.resolve({
              items: [{ value: 'bolt', labelKey: 'option.b' }],
              nextCursor: null,
            });
          }
          unfilteredCalls += 1;
          return Promise.resolve(
            unfilteredCalls === 1
              ? { items: [{ value: 'anvil', labelKey: 'option.a' }], nextCursor: null }
              : (clearedPage as unknown as OptionPage),
          );
        },
      });
      render(<Harness recorder={recorder} />);
      await settle();
      expect(latest(recorder).domainComplete).toBe(true);
      expect(recorder.invalid.at(-1)).toBe('OPTION_NO_LONGER_ELIGIBLE');

      await editTo(recorder, 'bo');
      await waitOutDebounce();
      await settle();
      expect(latest(recorder).domainComplete).toBe(true);
      expect(recorder.invalid.at(-1)).toBe('OPTION_NO_LONGER_ELIGIBLE');

      await editTo(recorder, '');
      await waitOutDebounce();
      await settle();
      expect(requests.at(-1)).toMatchObject({ query: '', dependsOn: { f_kind: 'a' } });
      expect(latest(recorder).domainComplete).toBe(true);
      expect(recorder.invalid.at(-1)).toBe('OPTION_NO_LONGER_ELIGIBLE');

      act(() => writeOf(recorder)('f_kind', 'b'));
      await settle();
      expect(requests.at(-1)).toMatchObject({ query: '', dependsOn: { f_kind: 'b' } });
      expect(latest(recorder).domainComplete).toBe(false);
      expect(recorder.invalid.at(-1)).toBe('');
    },
  );
});
