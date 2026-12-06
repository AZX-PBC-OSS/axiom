// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type {
  CompiledMessage,
  CompiledSchema,
  OptionItem,
  OptionPage,
} from '@azx-pbc/axiom-runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import { RenderedForm, browserDefer, formCopy } from '@azx-pbc/axiom-web';
import type { OptionRequest } from '@azx-pbc/axiom-react';
import { mountControl, storedValue } from './control-harness.js';
import type { ControlFixture } from './control-harness.js';

/**
 * The search a reader performs over a host-loaded domain, painted by the real adapter.
 *
 * The domain answers a page per request, so every case here reads what the loader was asked and
 * what the reader can see: the picker a combobox now paints, one request per settled text, a
 * page that never paints after its query moved, the busy and no-match sentences, and a record
 * that changes only when an option is chosen or the entry is cleared to empty (writing `null`
 * and restoring the first page).
 */

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** The debounce is a wall-clock fact, so the tests own the clock. */
beforeEach(() => {
  vi.useFakeTimers();
});

const CATALOG: readonly OptionItem[] = [
  { value: 'anvil', labelKey: 'part.anvil' },
  { value: 'bolt', labelKey: 'part.bolt' },
  { value: 'boiler', labelKey: 'part.boiler' },
  { value: 'cable', labelKey: 'part.cable' },
];

const LABELS: Readonly<Record<string, string>> = {
  'l.value': 'Part',
  'part.anvil': 'Anvil',
  'part.bolt': 'Bolt',
  'part.boiler': 'Boiler',
  'part.cable': 'Cable',
};

interface Source {
  readonly requests: OptionRequest[];
  readonly load: (request: OptionRequest) => Promise<OptionPage>;
}

/** A loader that searches and pages the catalog by the request it was handed. */
function sourceOf(pageOf: (request: OptionRequest) => readonly OptionItem[] = search): Source {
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

function search(request: OptionRequest): readonly OptionItem[] {
  return CATALOG.filter((item) =>
    String(item.value).toLowerCase().includes(request.query.toLowerCase()),
  );
}

const HOST_COMBOBOX: ControlFixture = {
  primitive: 'string',
  field: { optionSource: { kind: 'host', sourceId: 's_part' } },
  needsLoader: true,
};

function mountSearched(
  source: Source,
  options: { readonly initial?: string | null; readonly control?: 'combobox' | 'select' } = {},
): HTMLElement {
  const { container } = mountControl(options.control ?? 'combobox', HOST_COMBOBOX, {
    initialValues: { f_value: options.initial ?? null },
    translate: (key) => LABELS[key] ?? key,
    optionSources: { s_part: source.load },
    defer: browserDefer,
  });
  return container;
}

function combobox(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>('[data-binding="f_value"] input');
  if (input === null) throw new Error('no combobox entry');
  return input;
}

/**
 * The same combobox beside the declared field its source depends on.
 *
 * A host source may be keyed by another answer, so the painted page can shrink under an open list
 * without the reader touching the entry.
 */
const DEPENDENT_LABELS: Readonly<Record<string, string>> = {
  ...LABELS,
  'l.kind': 'Kind',
  'l.a': 'First',
  'l.b': 'Second',
};

interface DependentOptions {
  readonly withholdKind?: boolean;
  readonly initial?: string;
}

function dependentSchema(): CompiledSchema {
  const messages: Record<string, Readonly<Record<string, CompiledMessage>>> = {};
  for (const [key, text] of Object.entries(DEPENDENT_LABELS)) {
    messages[key] = {
      en: { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' },
    };
  }
  return {
    schemaId: 'search_dependent',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_kind',
        primitive: 'string',
        control: 'select',
        labelKey: 'l.kind',
        options: [
          { code: 'a', labelKey: 'l.a' },
          { code: 'b', labelKey: 'l.b' },
        ],
      },
      {
        fieldId: 'f_value',
        primitive: 'string',
        control: 'combobox',
        labelKey: 'l.value',
        optionSource: { kind: 'host', sourceId: 's_part', dependsOn: ['f_kind'] },
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.value',
        columns: 1,
        children: [
          { kind: 'field', fieldId: 'f_kind', colSpan: 1 },
          { kind: 'field', fieldId: 'f_value', colSpan: 1 },
        ],
      },
    ],
    messages,
  };
}

const DEPENDENT_SCHEMA = dependentSchema();

function dependentForm(source: Source, options: DependentOptions = {}): ReactElement {
  const schema = DEPENDENT_SCHEMA;
  return (
    <FormProvider
      compiled={schema}
      initialValues={{ f_kind: 'a', f_value: options.initial ?? null }}
      access={[
        { fieldId: 'f_kind', access: options.withholdKind === true ? 'hidden' : 'read_write' },
        { fieldId: 'f_value', access: 'read_write' },
      ]}
      idPrefix="search"
      idFactory={seededIdFactory('search')}
      optionSources={{ s_part: source.load }}
      defer={browserDefer}
    >
      <RenderedForm fields={schema.fields} translate={(key) => DEPENDENT_LABELS[key] ?? key} />
    </FormProvider>
  );
}

function mountDependent(source: Source, options: DependentOptions = {}) {
  return render(dependentForm(source, options));
}

function options(container: HTMLElement): readonly HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('[data-binding="f_value"] [role="option"]')];
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
  });
}

/** Runs the debounce out, so the loader is asked for the text the reader settled on. */
async function waitOutDebounce(): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(250);
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
  });
}

describe('a host-sourced combobox', () => {
  it('paints a picker where it used to paint a read-only value', async () => {
    const source = sourceOf();
    const container = mountSearched(source);
    await settle();

    const input = combobox(container);
    expect(input.getAttribute('role')).toBe('combobox');
    expect(input.getAttribute('aria-autocomplete')).toBe('list');
    fireEvent.focus(input);

    expect(options(container).map((option) => option.textContent)).toEqual([
      'Anvil',
      'Bolt',
      'Boiler',
      'Cable',
    ]);
  });

  it('asks the loader once for a settled query and trims the text it carries', async () => {
    const source = sourceOf();
    const container = mountSearched(source);
    await settle();
    expect(source.requests.map((request) => request.query)).toEqual(['']);

    const input = combobox(container);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '  bo  ' } });
    expect(source.requests).toHaveLength(1);
    await waitOutDebounce();
    expect(source.requests.map((request) => request.query)).toEqual(['', 'bo']);
    expect(options(container).map((option) => option.textContent)).toEqual(['Bolt', 'Boiler']);

    // The same text without its whitespace is the query already asked, so it is not a second
    // search: an edit that changes nothing the loader reads costs no request.
    fireEvent.change(input, { target: { value: 'bo' } });
    await waitOutDebounce();
    expect(source.requests).toHaveLength(2);
  });

  it('never paints a page whose query the reader already changed', async () => {
    const resolvers: ((page: OptionPage) => void)[] = [];
    const source: Source = {
      requests: [],
      load: (request) => {
        source.requests.push(request);
        return new Promise<OptionPage>((resolve) => {
          resolvers.push(resolve);
        });
      },
    };
    const container = mountSearched(source);
    await settle();
    expect(resolvers).toHaveLength(1);

    const input = combobox(container);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'bo' } });
    expect(source.requests[0]?.signal.aborted).toBe(true);

    resolvers[0]?.({ items: CATALOG, nextCursor: null });
    await settle();
    expect(options(container)).toEqual([]);

    await waitOutDebounce();
    expect(source.requests).toHaveLength(2);
    resolvers[1]?.({ items: CATALOG.slice(1, 2), nextCursor: null });
    await settle();
    expect(options(container).map((option) => option.textContent)).toEqual(['Bolt']);
  });

  it('states a busy listbox and a loading sentence while a page is in flight', async () => {
    const source: Source = {
      requests: [],
      load: () => new Promise<OptionPage>(() => {}),
    };
    const container = mountSearched(source);
    await settle();

    const input = combobox(container);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'bo' } });

    const listbox = container.querySelector('[data-binding="f_value"] [role="listbox"]');
    expect(listbox?.getAttribute('aria-busy')).toBe('true');
    expect(container.querySelector('[data-options-status]')?.textContent).toBe(
      formCopy('en').loadingOptions(),
    );
    expect(input.getAttribute('aria-expanded')).toBe('true');
  });

  it('states a no-match sentence an error is not', async () => {
    const source = sourceOf(() => []);
    const container = mountSearched(source);
    await settle();

    const input = combobox(container);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'zzz' } });
    await waitOutDebounce();
    await settle();

    const sentence = container.querySelector('[data-empty-options]')?.textContent;
    expect(sentence).toBe(formCopy('en').noMatches());
    expect(sentence).not.toBe(formCopy('en').emptyOptions());
    expect(container.querySelector('[role="alert"]')).toBeNull();

    // Clearing the text is no longer a search that matched nothing. The empty source states its
    // own answer again, rather than blaming the reader's now-empty query.
    fireEvent.change(input, { target: { value: '' } });
    await waitOutDebounce();
    await settle();
    expect(container.querySelector('[data-empty-options]')?.textContent).toBe(
      formCopy('en').emptyOptions(),
    );
  });

  it('writes nothing on Enter over unmatched text and restores the value on Escape', async () => {
    const source = sourceOf();
    const container = mountSearched(source, { initial: 'bolt' });
    await settle();
    const input = combobox(container);
    expect(input.value).toBe('Bolt');

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'zzz' } });
    await waitOutDebounce();
    fireEvent.keyDown(input, { key: 'Enter' });
    await settle();
    expect(storedValue(container)).toBe('bolt');

    // Escape drops the search: the entry shows the committed value again, and the domain is the
    // first page the source offers rather than the remains of the last search.
    expect(input.value).toBe('zzz');
    fireEvent.keyDown(input, { key: 'Escape' });
    await waitOutDebounce();
    expect(input.value).toBe('Bolt');
    expect(source.requests.at(-1)?.query).toBe('');
  });

  it('does not commit the highlighted option when Enter confirms an IME composition', async () => {
    const source = sourceOf();
    const container = mountSearched(source);
    await settle();
    const input = combobox(container);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'bo' } });
    await waitOutDebounce();
    expect(options(container)[0]?.textContent).toBe('Bolt');

    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    await settle();

    expect(storedValue(container)).toBeNull();
    expect(input.value).toBe('bo');
  });

  it('commits an option and leaves the entry showing the value it wrote', async () => {
    const source = sourceOf();
    const container = mountSearched(source);
    await settle();
    const input = combobox(container);

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'boi' } });
    await waitOutDebounce();
    const [boiler] = options(container);
    if (boiler === undefined) throw new Error('the query painted no option');
    fireEvent.mouseDown(boiler);
    await settle();
    await waitOutDebounce();

    expect(storedValue(container)).toBe('boiler');
    expect(input.value).toBe('Boiler');
    // The search the reader typed is not the record: the pages go back to the first one.
    expect(source.requests.at(-1)?.query).toBe('');
  });

  it('keeps the active entry inside a list a moved dependency shortened', async () => {
    // The dependency narrows the domain to one entry while the reader is standing on the last of
    // four: the entry the list points at, commits on Enter and announces has to stay one entry
    // that is painted.
    const source = sourceOf((request) =>
      request.dependsOn['f_kind'] === 'b' ? CATALOG.slice(2, 3) : CATALOG,
    );
    const { container } = mountDependent(source);
    await settle();
    const input = combobox(container);
    fireEvent.focus(input);
    expect(options(container)).toHaveLength(4);

    fireEvent.keyDown(input, { key: 'End' });
    expect(input.getAttribute('aria-activedescendant')).toBe(`${input.id}-option-3`);

    const kind = container.querySelector<HTMLSelectElement>('[data-binding="f_kind"] select');
    if (kind === null) throw new Error('no kind select');
    fireEvent.change(kind, { target: { value: 'b' } });
    await settle();

    // The list holds one entry now, and the entry is the one the list points at.
    expect(options(container)).toHaveLength(1);
    expect(input.getAttribute('aria-activedescendant')).toBe(`${input.id}-option-0`);

    fireEvent.keyDown(input, { key: 'Enter' });
    await settle();
    // Enter commits the entry the list points at, and the entry shows the value it wrote.
    expect(input.value).toBe('Boiler');
    fireEvent.focus(input);
    expect(
      options(container)
        .filter((option) => option.getAttribute('aria-selected') === 'true')
        .map((option) => option.textContent),
    ).toEqual(['Boiler']);
  });

  it('paints the value instead of a search when its dependency is withheld', async () => {
    // A domain keyed by a value this device may not read is not a search: no page is requested,
    // and an empty entry that accepted text would say nothing about why nothing is offered.
    const source = sourceOf();
    const { container } = mountDependent(source, { withholdKind: true, initial: 'bolt' });
    await settle();

    expect(source.requests).toEqual([]);
    expect(container.querySelector('[data-binding="f_value"] input')).toBeNull();
    // A host code has no label in the artifact, so a value painted rather than offered states the
    // record's own spelling, exactly as a read-only host field does everywhere else.
    expect(
      container.querySelector('[data-binding="f_value"] [data-readonly]')?.textContent,
    ).toContain('bolt');
  });

  it('keeps the visible entry and the revived request on one query across an unreadable basis', async () => {
    const source = sourceOf();
    const view = mountDependent(source, { initial: 'anvil' });
    await settle();
    const input = combobox(view.container);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'bo' } });
    await waitOutDebounce();
    expect(source.requests.at(-1)?.query).toBe('bo');

    view.rerender(dependentForm(source, { withholdKind: true, initial: 'anvil' }));
    await settle();
    expect(view.container.querySelector('[data-binding="f_value"] input')).toBeNull();

    view.rerender(dependentForm(source, { initial: 'anvil' }));
    await settle();
    const revived = combobox(view.container);
    fireEvent.focus(revived);
    expect(options(view.container).map((option) => option.textContent)).toEqual(['Bolt', 'Boiler']);
    // The composite preserves the reader's text while the domain is unreadable, so the revived
    // list and request both answer that same visible query rather than an invisible old filter.
    expect(source.requests.at(-1)?.query).toBe(revived.value.trim());
  });

  it('clears the committed value and restores the first page when the reader empties the entry', async () => {
    const source = sourceOf();
    const container = mountSearched(source, { initial: 'cable' });
    await settle();
    const input = combobox(container);

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'bo' } });
    await waitOutDebounce();
    expect(options(container).map((option) => option.textContent)).toEqual(['Bolt', 'Boiler']);

    // Emptying the entry clears the committed value (matching static combobox) and restores the
    // first page the source offers.
    fireEvent.change(input, { target: { value: '' } });
    await waitOutDebounce();
    await settle();
    expect(source.requests.at(-1)?.query).toBe('');
    expect(options(container).map((option) => option.textContent)).toEqual([
      'Anvil',
      'Bolt',
      'Boiler',
      'Cable',
    ]);
    expect(storedValue(container)).toBeNull();
  });

  it('hands a page that marks an item unavailable to the choice list, which states the reason', async () => {
    const source = sourceOf(() => [
      { value: 'anvil', labelKey: 'part.anvil' },
      {
        value: 'bolt',
        labelKey: 'part.bolt',
        available: false,
        unavailableMessageKey: 'part.bolt.reason',
      },
    ]);
    const { container } = mountControl('combobox', HOST_COMBOBOX, {
      initialValues: { f_value: null },
      translate: (key) => (key === 'part.bolt.reason' ? 'Out of stock' : (LABELS[key] ?? key)),
      optionSources: { s_part: source.load },
      defer: browserDefer,
    });
    await settle();

    // Availability is a fact about a code, and a native affordance cannot state "pressable but
    // refused": the reference renderer paints the choice list whenever a page answers one, so
    // the search gives way to the list that can say why.
    const listed = [...container.querySelectorAll<HTMLElement>('[role="option"]')];
    const refused = listed.find((option) => option.textContent?.includes('Out of stock'));
    if (refused === undefined) throw new Error('the unavailable entry is not painted as such');
    expect(refused.getAttribute('aria-disabled')).toBe('true');
    expect(refused.hasAttribute('disabled')).toBe(false);
    expect(container.querySelector('[data-binding="f_value"] input')).toBeNull();

    // The entry is refused and still pressable: the record may hold it, and a host that stages a
    // confirmation decides what the press becomes.
    fireEvent.click(refused);
    await settle();
    expect(storedValue(container)).toBe('bolt');
  });

  it('restores the committed value and first page when focus leaves the entry', async () => {
    const source = sourceOf();
    const container = mountSearched(source, { initial: 'cable' });
    await settle();
    const input = combobox(container);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'bo' } });
    await waitOutDebounce();

    fireEvent.blur(input);
    await waitOutDebounce();
    await settle();

    expect(input.value).toBe('Cable');
    expect(storedValue(container)).toBe('cable');
    expect(source.requests.at(-1)?.query).toBe('');
    fireEvent.focus(input);
    expect(options(container)).toHaveLength(4);
  });

  it('loads the next page of the visible query and resets after leaving the paging action', async () => {
    const many = Array.from({ length: 120 }, (_, index) => ({
      value: `bolt-${String(index)}`,
      labelKey: `part.bolt.${String(index)}`,
    }));
    const source = sourceOf((request) =>
      many.filter((item) => item.labelKey.includes(request.query)),
    );
    const container = mountSearched(source);
    await settle();
    const input = combobox(container);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'bolt' } });
    await waitOutDebounce();
    expect(options(container)).toHaveLength(50);
    const more = container.querySelector<HTMLButtonElement>('[data-options-more] button');
    if (more === null) throw new Error('the first page offered no load-more action');

    // Moving to the action blurs the entry before the press activates it. That ordering must
    // not clear the query or remove the action whose press is requesting the next page.
    fireEvent.blur(input, { relatedTarget: more });
    fireEvent.click(more);
    await waitOutDebounce();
    await settle();

    expect(source.requests.map((request) => [request.query, request.cursor])).toEqual([
      ['', null],
      ['bolt', null],
      ['bolt', '50'],
    ]);
    expect(options(container)).toHaveLength(100);

    // Returning from the action to the entry is still inside the composite and costs no reset.
    fireEvent.blur(more, { relatedTarget: input });
    fireEvent.focus(input);
    expect(input.value).toBe('bolt');
    expect(source.requests).toHaveLength(3);

    // The action is still present, so leaving it is the composite's blur: only now does the
    // committed entry and the first page return.
    fireEvent.blur(input, { relatedTarget: more });
    fireEvent.focus(more);
    fireEvent.blur(more);
    await waitOutDebounce();
    await settle();
    expect(input.value).toBe('');
    expect(source.requests.at(-1)).toMatchObject({ query: '', cursor: null });
    fireEvent.focus(input);
    expect(options(container)).toHaveLength(50);
  });

  it('moves the active option with the arrow keys and names it to the entry', async () => {
    const source = sourceOf();
    const container = mountSearched(source);
    await settle();
    const input = combobox(container);
    fireEvent.focus(input);
    const scrolling = vi.fn<(options?: ScrollIntoViewOptions) => void>();
    for (const option of options(container)) option.scrollIntoView = scrolling;

    fireEvent.keyDown(input, { key: 'End' });
    expect(input.getAttribute('aria-activedescendant')).toBe(`${input.id}-option-3`);
    expect(scrolling).toHaveBeenCalledWith({ block: 'nearest' });
    // Every relation the entry states resolves to the element it names, so the list is the one a
    // screen reader reads and the active option is one that is painted.
    const listbox = input.getAttribute('aria-controls') ?? '';
    const active = input.getAttribute('aria-activedescendant') ?? '';
    expect(document.getElementById(listbox)?.getAttribute('role')).toBe('listbox');
    expect(document.getElementById(active)?.getAttribute('role')).toBe('option');
    fireEvent.keyDown(input, { key: 'Home' });
    expect(input.getAttribute('aria-activedescendant')).toBe(`${input.id}-option-0`);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input.getAttribute('aria-activedescendant')).toBe(`${input.id}-option-1`);
    fireEvent.keyDown(input, { key: 'Enter' });
    await settle();
    expect(storedValue(container)).toBe('bolt');
  });
});

describe('a domain that is not searched', () => {
  it('asks no loader for a declared-options combobox', async () => {
    const load = vi.fn(async () => ({ items: CATALOG, nextCursor: null }));
    const { container } = mountControl(
      'combobox',
      { primitive: 'string', field: { options: [{ code: 'a', labelKey: 'l.value' }] } },
      { optionSources: { s_part: load }, translate: (key) => LABELS[key] ?? key },
    );
    const input = combobox(container);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'an' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await settle();
    expect(load).not.toHaveBeenCalled();
  });

  it('keeps the paged select a host-sourced select always painted', async () => {
    const source = sourceOf();
    const container = mountSearched(source, { control: 'select' });
    await settle();
    expect(container.querySelectorAll('[data-binding="f_value"] option')).toHaveLength(5);
    expect(container.querySelector('[data-binding="f_value"] select')).not.toBeNull();
    expect(container.querySelector('[data-binding="f_value"] [role="combobox"]')).toBeNull();
  });
});
