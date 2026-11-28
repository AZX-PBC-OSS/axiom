// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AccessEntry,
  CompiledMessage,
  CompiledSchema,
  OptionItem,
  OptionPage,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { FormProvider, useAsyncOptions, useField, useForm } from '@azx-pbc/axiom-react';
import type { AsyncOptionList, OptionRequest, QueryDefer } from '@azx-pbc/axiom-react';

/**
 * Review probe: a page list whose declared dependency becomes one the device may not read.
 *
 * The page machine states one rule for that situation, in `store/option-pages.ts`: "A dependency
 * the access answer withholds makes the basis unreadable: the pages are dropped and no request is
 * made, because a stale domain must never stand in for a value this device may not read", and
 * `AsyncOptionList.readable` is published as "false when a withheld dependency prevented any
 * request".
 *
 * The basis signature the machine compares is built from the dependency *values*, the record date
 * and the access version — `readable` itself is not one of the members. This probe drives the
 * case the signature cannot distinguish: a dependency that is absent (so its basis value is
 * `undefined`) and then becomes withheld by the flattened `access` projection, which carries no
 * version to move.
 */

afterEach(cleanup);

function plain(source: string): CompiledMessage {
  return { source, nodes: [{ kind: 'content', value: source }], locale: 'en' };
}

const SCHEMA: CompiledSchema = {
  schemaId: 'react_review_option_basis_withheld_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_kind',
      primitive: 'string',
      control: 'select',
      options: [
        { code: 'a', labelKey: 'option.a' },
        { code: 'b', labelKey: 'option.b' },
      ],
    },
    {
      fieldId: 'f_choice',
      primitive: 'string',
      control: 'select',
      optionSource: { kind: 'host', sourceId: 's_choice', dependsOn: ['f_kind'] },
    },
  ],
  messages: { 'option.a': { en: plain('A') }, 'option.b': { en: plain('B') } },
};

const WIDE: readonly AccessEntry[] = [
  { fieldId: 'f_kind', access: 'read_write' },
  { fieldId: 'f_choice', access: 'read_write' },
];

/** The same projection with the dependency withheld from this device. */
const NARROW: readonly AccessEntry[] = [
  { fieldId: 'f_kind', access: 'hidden' },
  { fieldId: 'f_choice', access: 'read_write' },
];

/** No value for either field: the dependency is *absent*, not a value the device may not read. */
const VALUES: Readonly<Record<string, WireValue>> = {};

const ITEMS: readonly OptionItem[] = [
  { value: 'a-first', labelKey: 'option.a' },
  { value: 'b-first', labelKey: 'option.b' },
];

const deferWithTheTestClock: QueryDefer = (callback, delayMs) => {
  const handle = setTimeout(callback, delayMs);
  return (): void => {
    clearTimeout(handle);
  };
};

interface Probe {
  readonly requests: OptionRequest[];
  readonly lists: AsyncOptionList[];
  readonly withheld: boolean[];
  readonly reloads: (() => void)[];
}

function page(): OptionPage {
  return { items: ITEMS, nextCursor: null };
}

function Picker({ probe }: { readonly probe: Probe }): React.ReactElement {
  const list = useAsyncOptions('f_choice');
  const field = useField('f_kind');
  probe.lists.push(list);
  probe.withheld.push(field.withheld);
  probe.reloads.push(list.reload);
  return <span data-testid="items">{list.items.map((item) => String(item.value)).join(',')}</span>;
}

function Driver(): React.ReactElement {
  useForm();
  return <span />;
}

function Harness({
  probe,
  access,
  values = VALUES,
}: {
  readonly probe: Probe;
  readonly access: readonly AccessEntry[];
  readonly values?: Readonly<Record<string, WireValue>>;
}): React.ReactElement {
  return (
    <FormProvider
      compiled={SCHEMA}
      initialValues={values}
      access={access}
      optionSources={{
        s_choice: (request) => {
          probe.requests.push(request);
          return Promise.resolve(page());
        },
      }}
      defer={deferWithTheTestClock}
    >
      <Driver />
      <Picker probe={probe} />
    </FormProvider>
  );
}

function latest(probe: Probe): AsyncOptionList {
  const list = probe.lists.at(-1);
  if (list === undefined) throw new Error('the picker never rendered');
  return list;
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
  });
}

describe('a page list whose declared dependency becomes withheld', () => {
  it('states readable: false and keeps no domain gathered under the wider access', async () => {
    const probe: Probe = { requests: [], lists: [], withheld: [], reloads: [] };
    const view = render(<Harness probe={probe} access={WIDE} />);
    await settle();
    expect(probe.requests).toHaveLength(1);
    expect(latest(probe).items.map((item) => item.value)).toEqual(['a-first', 'b-first']);
    expect(latest(probe).readable).toBe(true);

    // The host narrows the projection: the dependency this device must not read is withheld.
    view.rerender(<Harness probe={probe} access={NARROW} />);
    await settle();

    // The engine withholds that dependency, which is the fact the page machine keys on.
    const afterNarrow = latest(probe);
    const requestsBeforeReload = probe.requests.length;
    act(() => afterNarrow.reload());
    await settle();
    expect({
      dependencyWithheld: probe.withheld.at(-1),
      readable: afterNarrow.readable,
      items: afterNarrow.items.map((item) => item.value),
      requestsBeforeReload,
      requestsAfterReload: probe.requests.length,
      lastRequestDependsOn: probe.requests.at(-1)?.dependsOn,
    }).toEqual({
      dependencyWithheld: true,
      readable: false,
      items: [],
      requestsBeforeReload: 1,
      requestsAfterReload: 1,
      lastRequestDependsOn: { f_kind: undefined },
    });
  });

  it('drops the pages when the dependency it was keyed on held a value and is withheld', async () => {
    const probe: Probe = { requests: [], lists: [], withheld: [], reloads: [] };
    // The same narrowing, one fact apart: the dependency held a value when the page loaded, so
    // its basis signature moves and the machine takes the path the docstring states.
    const view = render(<Harness probe={probe} access={WIDE} values={{ f_kind: 'a' }} />);
    await settle();
    expect(probe.requests).toHaveLength(1);
    expect(probe.requests[0]?.dependsOn).toEqual({ f_kind: 'a' });

    view.rerender(<Harness probe={probe} access={NARROW} values={{ f_kind: 'a' }} />);
    await settle();

    expect({
      dependencyWithheld: probe.withheld.at(-1),
      readable: latest(probe).readable,
      items: latest(probe).items,
      requests: probe.requests.length,
    }).toEqual({ dependencyWithheld: true, readable: false, items: [], requests: 1 });
  });

  it('refuses search loader calls after an absent dependency becomes withheld', async () => {
    const scheduled: (() => void)[] = [];
    const defer: QueryDefer = (callback) => {
      scheduled.push(callback);
      return (): void => {};
    };
    const probe: Probe = { requests: [], lists: [], withheld: [], reloads: [] };
    const view = render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={VALUES}
        access={WIDE}
        optionSources={{
          s_choice: (request) => {
            probe.requests.push(request);
            return Promise.resolve(page());
          },
        }}
        defer={defer}
      >
        <Driver />
        <Picker probe={probe} />
      </FormProvider>,
    );
    await settle();
    expect(probe.requests).toHaveLength(1);

    view.rerender(
      <FormProvider
        compiled={SCHEMA}
        initialValues={VALUES}
        access={NARROW}
        optionSources={{
          s_choice: (request) => {
            probe.requests.push(request);
            return Promise.resolve(page());
          },
        }}
        defer={defer}
      >
        <Driver />
        <Picker probe={probe} />
      </FormProvider>,
    );
    await settle();
    expect(latest(probe).readable).toBe(false);
    expect(latest(probe).items).toEqual([]);

    act(() => latest(probe).search('a'));
    for (const run of scheduled) {
      act(() => run());
    }
    await settle();

    expect(probe.requests).toHaveLength(1);
    expect(latest(probe).items).toEqual([]);
    expect(latest(probe).readable).toBe(false);
  });
});
