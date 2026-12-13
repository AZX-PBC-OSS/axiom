// @vitest-environment jsdom
import { FormProvider, seededIdFactory, useAsyncOptions, useField } from '@azx-pbc/axiom-react';
import type { OptionLoader } from '@azx-pbc/axiom-react';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { HostActionsContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import { message } from './compiled-message.js';

/**
 * `rank` and `tags` paint their declared domain.
 *
 * They used to fall through to a comma-separated text box even when the field declared options
 * or another field's recorded array as its source. A real domain is a multi-selection, and a
 * ranking is the order on screen: a native multi-select reports membership, not order, so the
 * ranking writes the sequence the user moved into.
 */

afterEach(cleanup);

const MESSAGES = {
  'l.section': { en: message('Record') },
  'l.rank': { en: message('Rank them') },
  'l.rank_async': { en: message('Rank the source') },
  'l.rank_duration': { en: message('Rank the pauses') },
  'l.multi': { en: message('Choose several') },
  'l.tags': { en: message('Tags') },
  'l.source': { en: message('Source values') },
  'l.a': { en: message('Cheddar') },
  'l.b': { en: message('Brie') },
  'l.five_min': { en: message('Five minutes') },
  'l.ten_min': { en: message('Ten minutes') },
  'l.flags': { en: message('Flags') },
  'l.moments': { en: message('Moments') },
  'l.clock': { en: message('Clock') },
};

/** What the component's `translate` prop returns; the test reads the rendered label, not the key. */
const LABELS: Readonly<Record<string, string>> = {
  'l.a': 'Cheddar',
  'l.b': 'Brie',
  'l.five_min': 'Five minutes',
  'l.ten_min': 'Ten minutes',
  'l.flags': 'Flags',
  'l.moments': 'Moments',
  'l.clock': 'Clock',
  'l.tags': 'Tags',
};
const translate = (key: string): string => LABELS[key] ?? key;

const DOCUMENT: CompiledSchema = {
  schemaId: 'theme_list_options',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_rank',
      primitive: 'array',
      control: 'rank',
      labelKey: 'l.rank',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'string' },
      options: [
        { code: 'a', labelKey: 'l.a' },
        { code: 'b', labelKey: 'l.b' },
      ],
    },
    {
      fieldId: 'f_rank_async',
      primitive: 'array',
      control: 'rank',
      labelKey: 'l.rank_async',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'string' },
      optionSource: { kind: 'field', fieldId: 'f_source' },
    },
    {
      fieldId: 'f_rank_duration',
      primitive: 'array',
      control: 'rank',
      labelKey: 'l.rank_duration',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'duration', unit: 'minutes' },
      options: [
        { code: 5, labelKey: 'l.five_min' },
        { code: 10, labelKey: 'l.ten_min' },
      ],
    },
    {
      fieldId: 'f_multi',
      primitive: 'array',
      control: 'multiselect',
      labelKey: 'l.multi',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'string' },
      options: [
        { code: 'a', labelKey: 'l.a' },
        { code: 'b', labelKey: 'l.b' },
      ],
    },
    {
      fieldId: 'f_tags',
      primitive: 'array',
      control: 'tags',
      labelKey: 'l.tags',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'string' },
      optionSource: { kind: 'field', fieldId: 'f_source' },
    },
    {
      fieldId: 'f_source',
      primitive: 'array',
      control: 'multiselect',
      labelKey: 'l.source',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'string' },
    },
    {
      fieldId: 'f_flags',
      primitive: 'array',
      control: 'tags',
      labelKey: 'l.flags',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'boolean' },
    },
    {
      fieldId: 'f_moments',
      primitive: 'array',
      control: 'tags',
      labelKey: 'l.moments',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'instant' },
    },
    {
      fieldId: 'f_clock',
      primitive: 'array',
      control: 'tags',
      labelKey: 'l.clock',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'time' },
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [
        { kind: 'field', fieldId: 'f_rank', colSpan: 1 },
        { kind: 'field', fieldId: 'f_rank_async', colSpan: 1 },
        { kind: 'field', fieldId: 'f_rank_duration', colSpan: 1 },
        { kind: 'field', fieldId: 'f_multi', colSpan: 1 },
        { kind: 'field', fieldId: 'f_tags', colSpan: 1 },
        { kind: 'field', fieldId: 'f_source', colSpan: 1 },
        { kind: 'field', fieldId: 'f_flags', colSpan: 1 },
        { kind: 'field', fieldId: 'f_moments', colSpan: 1 },
        { kind: 'field', fieldId: 'f_clock', colSpan: 1 },
      ],
    },
  ],
  messages: MESSAGES,
};

const ACCESS = [
  { fieldId: 'f_rank', access: 'read_write' as const },
  { fieldId: 'f_rank_async', access: 'read_write' as const },
  { fieldId: 'f_rank_duration', access: 'read_write' as const },
  { fieldId: 'f_multi', access: 'read_write' as const },
  { fieldId: 'f_tags', access: 'read_write' as const },
  { fieldId: 'f_source', access: 'read_write' as const },
  { fieldId: 'f_flags', access: 'read_write' as const },
  { fieldId: 'f_moments', access: 'read_write' as const },
  { fieldId: 'f_clock', access: 'read_write' as const },
];

/** The stored value, so a test reads the record rather than the markup that agrees with it. */
function RankValueReader({ fieldId }: { readonly fieldId: string }): ReactElement {
  const field = useField(fieldId);
  return <output data-testid={`value:${fieldId}`}>{JSON.stringify(field.value)}</output>;
}

function surface(): ReactElement {
  return (
    <FormProvider
      compiled={DOCUMENT}
      initialValues={{
        f_rank: ['b', 'a'],
        f_rank_async: ['b'],
        f_rank_duration: [{ amount: 5, unit: 'minutes' }],
        f_multi: ['b'],
        f_tags: ['b'],
        f_source: ['a', 'b'],
        f_flags: [true, false],
        f_moments: ['2026-11-20T00:00:00.000Z'],
        f_clock: ['09:00', '10:00'],
      }}
      access={ACCESS}
      idPrefix="lists"
      idFactory={seededIdFactory('lists')}
    >
      <RenderedForm fields={DOCUMENT.fields} translate={translate} />
      <RankValueReader fieldId="f_rank" />
      <RankValueReader fieldId="f_rank_async" />
      <RankValueReader fieldId="f_rank_duration" />
    </FormProvider>
  );
}

describe('a list control with a declared domain', () => {
  it('paints static options as a checkbox group, not free text or a native multi-select', () => {
    render(surface());
    const group = document.querySelector<HTMLFieldSetElement>(
      '[data-binding="f_multi"] fieldset.ax-checklist',
    );
    if (group === null) throw new Error('f_multi is not a checkbox group');
    const boxes = [...group.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes.map((box) => box.value)).toEqual(['a', 'b']);
    expect(boxes.map((box) => box.checked)).toEqual([false, true]);
    expect(boxes.map((box) => box.closest('label')?.textContent)).toEqual(['Cheddar', 'Brie']);
    expect(document.querySelector('[data-binding="f_multi"] select')).toBeNull();
  });

  it('writes a ranking in the order the user moves it', () => {
    render(surface());
    const labels = (): readonly string[] =>
      [...document.querySelectorAll('[data-binding="f_rank"] .ax-rank-label')].map(
        (element) => element.textContent ?? '',
      );
    // `f_rank` starts as ['b', 'a'], so Brie is first.
    expect(labels()).toEqual(['Brie', 'Cheddar']);
    const down = document.querySelector<HTMLButtonElement>('[aria-label="Move Brie down"]');
    if (down === null) throw new Error('no move-down control');
    fireEvent.click(down);
    expect(labels()).toEqual(['Cheddar', 'Brie']);
    expect(document.querySelector('[data-testid="value:f_rank"]')?.textContent).toBe('["a","b"]');
  });

  it('loads a ranked domain from another field and appends in order', async () => {
    render(surface());
    await waitFor(() => {
      expect(document.querySelectorAll('[data-binding="f_rank_async"] .ax-rank-item')).toHaveLength(
        1,
      );
    });
    const labels = (): readonly string[] =>
      [...document.querySelectorAll('[data-binding="f_rank_async"] .ax-rank-label')].map(
        (element) => element.textContent ?? '',
      );
    expect(labels()).toEqual(['b']);
    const add = document.querySelector<HTMLSelectElement>(
      '[data-binding="f_rank_async"] select.ax-control--rank',
    );
    if (add === null) throw new Error('the ranking has no add picker');
    fireEvent.change(add, { target: { value: '0' } });
    expect(labels()).toEqual(['b', 'a']);
    expect(document.querySelector('[data-testid="value:f_rank_async"]')?.textContent).toBe(
      '["b","a"]',
    );
  });

  it('writes a declared duration code as its wire value and never offers a held one twice', () => {
    render(surface());
    const field = (): HTMLElement => {
      const element = document.querySelector<HTMLElement>('[data-binding="f_rank_duration"]');
      if (element === null) throw new Error('the duration ranking did not render');
      return element;
    };
    expect(
      [...field().querySelectorAll('.ax-rank-label')].map((element) => element.textContent),
    ).toEqual(['Five minutes']);

    const add = field().querySelector<HTMLSelectElement>('select.ax-control--rank');
    if (add === null) throw new Error('the ranking has no add picker');
    // The held five-minute item is recognised through its wire value, so it is not offered again.
    expect([...add.options].map((option) => option.textContent)).toEqual([
      'Add an option…',
      'Ten minutes',
    ]);

    fireEvent.change(add, { target: { value: '0' } });
    expect(document.querySelector('[data-testid="value:f_rank_duration"]')?.textContent).toBe(
      '[{"amount":5,"unit":"minutes"},{"amount":10,"unit":"minutes"}]',
    );
  });

  it('paints a sourced tags domain as a checkbox group', async () => {
    render(surface());
    await waitFor(() => {
      const boxes = document.querySelectorAll(
        '[data-binding="f_tags"] fieldset.ax-checklist input[type="checkbox"]',
      );
      expect(boxes.length).toBe(2);
    });
    const group = document.querySelector<HTMLFieldSetElement>(
      '[data-binding="f_tags"] fieldset.ax-checklist',
    );
    if (group === null) throw new Error('f_tags is not a checkbox group');
    const boxes = [...group.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes.map((box) => box.checked)).toEqual([false, true]);
    expect(boxes.map((box) => box.closest('label')?.textContent)).toEqual(['a', 'b']);
    expect(document.querySelector('[data-binding="f_tags"] select')).toBeNull();
  });
});

describe('a list with no freeform text entry', () => {
  it('paints an unsourced boolean ranking with repeated rows as a read-only value', () => {
    const schema: CompiledSchema = {
      schemaId: 'boolean_rank_repeat',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_flags',
          primitive: 'array',
          control: 'rank',
          labelKey: 'l.flags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'boolean' },
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_flags', colSpan: 1 }],
        },
      ],
      messages: MESSAGES,
    };

    render(
      <FormProvider
        compiled={schema}
        initialValues={{ f_flags: [true, false, true] }}
        access={[{ fieldId: 'f_flags', access: 'read_write' }]}
        idFactory={seededIdFactory('boolean-rank-repeat')}
      >
        <RenderedForm fields={schema.fields} translate={translate} />
      </FormProvider>,
    );

    expect(screen.getByLabelText('Flags').textContent).toBe('Yes, No, Yes');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('paints an unsourced string ranking with repeated rows as a read-only value without duplicate-key warnings', () => {
    const schema: CompiledSchema = {
      schemaId: 'string_rank_repeat',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_notes',
          primitive: 'array',
          control: 'rank',
          labelKey: 'l.tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'string' },
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_notes', colSpan: 1 }],
        },
      ],
      messages: MESSAGES,
    };

    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(
        <FormProvider
          compiled={schema}
          initialValues={{ f_notes: ['a', 'b', 'a'] }}
          access={[{ fieldId: 'f_notes', access: 'read_write' }]}
          idFactory={seededIdFactory('string-rank-repeat')}
        >
          <RenderedForm fields={schema.fields} translate={translate} />
        </FormProvider>,
      );

      expect(screen.getByLabelText('Tags').textContent).toBe('a, b, a');
      expect(screen.queryByRole('button')).toBeNull();
      expect(document.querySelector('[data-binding="f_notes"] select')).toBeNull();
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it('paints unsourced date, decimal, and money rankings as read-only values', () => {
    const schema: CompiledSchema = {
      schemaId: 'scalar_rank_unsourced',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_dates',
          primitive: 'array',
          control: 'rank',
          labelKey: 'l.dates',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'date' },
        },
        {
          fieldId: 'f_weights',
          primitive: 'array',
          control: 'rank',
          labelKey: 'l.weights',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'decimal' },
        },
        {
          fieldId: 'f_prices',
          primitive: 'array',
          control: 'rank',
          labelKey: 'l.prices',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'money', currency: 'USD', scale: 2 },
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_dates', colSpan: 1 },
            { kind: 'field', fieldId: 'f_weights', colSpan: 1 },
            { kind: 'field', fieldId: 'f_prices', colSpan: 1 },
          ],
        },
      ],
      messages: {
        ...MESSAGES,
        'l.dates': { en: message('Dates') },
        'l.weights': { en: message('Weights') },
        'l.prices': { en: message('Prices') },
      },
    };
    const rankLabels: Readonly<Record<string, string>> = {
      ...LABELS,
      'l.dates': 'Dates',
      'l.weights': 'Weights',
      'l.prices': 'Prices',
    };

    render(
      <FormProvider
        compiled={schema}
        initialValues={{
          f_dates: ['2026-01-15', '2026-02-20'],
          f_weights: ['1.5', '2.25'],
          f_prices: [
            { minor: '1250', currency: 'USD', scale: 2 },
            { minor: '2500', currency: 'USD', scale: 2 },
          ],
        }}
        access={[
          { fieldId: 'f_dates', access: 'read_write' },
          { fieldId: 'f_weights', access: 'read_write' },
          { fieldId: 'f_prices', access: 'read_write' },
        ]}
        idFactory={seededIdFactory('scalar-rank-unsourced')}
      >
        <RenderedForm fields={schema.fields} translate={(key) => rankLabels[key] ?? key} />
      </FormProvider>,
    );

    expect(screen.getByLabelText('Dates').textContent).toContain('15 January 2026');
    expect(screen.getByLabelText('Weights').textContent).toBe('1.5, 2.25');
    expect(screen.getByLabelText('Prices').textContent).toContain('12.50');
    expect(screen.queryByRole('button')).toBeNull();
    expect(document.querySelector('select')).toBeNull();
  });

  it('paints boolean, instant and time arrays through the read-only value fallback', () => {
    render(surface());
    // A boolean and a list have no locale-neutral spelling in the library, so the shipped
    // catalogue words them; a time keeps its canonical clock reading.
    expect(screen.getByLabelText('Flags').textContent).toBe('Yes, No');
    expect(screen.getByLabelText('Clock').textContent).toBe('09:00, 10:00');
    // An instant is formatted in the catalogue's words, never as the raw wire spelling.
    const moments = screen.getByLabelText('Moments');
    expect(moments.textContent).toContain('20 November 2026');
    expect(moments.textContent).toContain('UTC');
    expect(moments.textContent).not.toContain('2026-11-20T00:00:00.000Z');
    // Read-only means no entry: a free-text box would write values the wire refuses.
    for (const label of ['Flags', 'Moments', 'Clock']) {
      expect(screen.queryByRole('textbox', { name: label })).toBeNull();
    }
  });
});

describe('paginated host list and rank deduplication', () => {
  const overlappingLoader: OptionLoader = async (request) =>
    request.cursor === null
      ? {
          items: [{ value: 'a', labelKey: 'l.a' }],
          nextCursor: 'page-2',
        }
      : {
          items: [
            { value: 'a', labelKey: 'l.a' },
            { value: 'b', labelKey: 'l.b' },
          ],
          nextCursor: null,
        };

  function FieldStateProbe({ fieldId }: { readonly fieldId: string }): ReactElement {
    const field = useField(fieldId);
    const pages = useAsyncOptions(fieldId);
    return (
      <>
        <output data-testid={`value:${fieldId}`}>{JSON.stringify(field.value)}</output>
        <output data-testid={`errors:${fieldId}`}>
          {JSON.stringify(field.errors.map((error) => error.kind))}
        </output>
        {pages.hasMore ? (
          <button type="button" data-testid={`more:${fieldId}`} onClick={() => pages.loadMore()}>
            Load page
          </button>
        ) : null}
      </>
    );
  }

  it.each([false, true] as const)(
    'deduplicates overlapping host list pages with nativeMultiSelect=%s and selects page-2 entries cleanly',
    async (nativeMultiSelect) => {
      const schema: CompiledSchema = {
        schemaId: 'host_list_overlap',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_host_multi',
            primitive: 'array',
            control: 'multiselect',
            labelKey: 'l.multi',
            rowKey: { mode: 'assigned' },
            items: { primitive: 'string' },
            optionSource: { kind: 'host', sourceId: 's_list' },
          },
        ],
        layout: [
          {
            kind: 'section',
            titleKey: 'l.section',
            columns: 1,
            children: [{ kind: 'field', fieldId: 'f_host_multi', colSpan: 1 }],
          },
        ],
        messages: MESSAGES,
      };

      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        render(
          <FormProvider
            compiled={schema}
            initialValues={{ f_host_multi: ['a'] }}
            access={[{ fieldId: 'f_host_multi', access: 'read_write' }]}
            optionSources={{ s_list: overlappingLoader }}
            showErrors="always"
            idPrefix="host-list"
            idFactory={seededIdFactory('host-list')}
          >
            <HostActionsContext.Provider value={{ nativeMultiSelect }}>
              <RenderedForm fields={schema.fields} translate={translate} />
              <FieldStateProbe fieldId="f_host_multi" />
            </HostActionsContext.Provider>
          </FormProvider>,
        );

        await waitFor(() => {
          expect(
            screen.getByRole('button', { name: formCopy('en').loadMoreOptions() }),
          ).toBeTruthy();
        });
        fireEvent.click(screen.getByRole('button', { name: formCopy('en').loadMoreOptions() }));
        await waitFor(() => {
          expect(
            screen.queryByRole('button', { name: formCopy('en').loadMoreOptions() }),
          ).toBeNull();
        });

        if (nativeMultiSelect) {
          const select = document.querySelector<HTMLSelectElement>(
            '[data-binding="f_host_multi"] select',
          );
          if (select === null) throw new Error('native multi-select did not render');
          expect([...select.options].map((option) => option.textContent)).toEqual([
            'Cheddar',
            'Brie',
          ]);
          const first = select.options[0];
          const second = select.options[1];
          if (first === undefined || second === undefined) {
            throw new Error('expected two deduplicated options');
          }
          first.selected = true;
          second.selected = true;
          fireEvent.change(select);
        } else {
          const boxes = [
            ...document.querySelectorAll<HTMLInputElement>(
              '[data-binding="f_host_multi"] input[type="checkbox"]',
            ),
          ];
          expect(boxes).toHaveLength(2);
          expect(boxes.map((box) => box.closest('label')?.textContent)).toEqual([
            'Cheddar',
            'Brie',
          ]);
          const second = boxes[1];
          if (second === undefined) throw new Error('expected second checkbox');
          fireEvent.click(second);
        }

        expect(screen.getByTestId('value:f_host_multi').textContent).toBe('["a","b"]');
        expect(screen.getByTestId('errors:f_host_multi').textContent).toBe('[]');
        expect(consoleError).not.toHaveBeenCalled();
      } finally {
        consoleError.mockRestore();
      }
    },
  );

  it('deduplicates overlapping host rank pages without duplicate keys and adds page-2 entries cleanly', async () => {
    const schema: CompiledSchema = {
      schemaId: 'host_rank_overlap',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_host_rank',
          primitive: 'array',
          control: 'rank',
          labelKey: 'l.rank',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'string' },
          optionSource: { kind: 'host', sourceId: 's_rank' },
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_host_rank', colSpan: 1 }],
        },
      ],
      messages: MESSAGES,
    };

    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(
        <FormProvider
          compiled={schema}
          initialValues={{ f_host_rank: [] }}
          access={[{ fieldId: 'f_host_rank', access: 'read_write' }]}
          optionSources={{ s_rank: overlappingLoader }}
          showErrors="always"
          idPrefix="host-rank"
          idFactory={seededIdFactory('host-rank')}
        >
          <RenderedForm fields={schema.fields} translate={translate} />
          <FieldStateProbe fieldId="f_host_rank" />
        </FormProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('more:f_host_rank')).toBeTruthy();
      });
      fireEvent.click(screen.getByTestId('more:f_host_rank'));
      await waitFor(() => {
        expect(screen.queryByTestId('more:f_host_rank')).toBeNull();
      });

      const add = document.querySelector<HTMLSelectElement>(
        '[data-binding="f_host_rank"] select.ax-control--rank',
      );
      if (add === null) throw new Error('the host ranking has no add picker');
      // Placeholder + 2 unique options (`a`, `b`), never a duplicate `a`.
      expect([...add.options].map((option) => option.textContent)).toEqual([
        'Add an option…',
        'Cheddar',
        'Brie',
      ]);

      fireEvent.change(add, { target: { value: '1' } });
      expect(screen.getByTestId('value:f_host_rank').textContent).toBe('["b"]');
      expect(screen.getByTestId('errors:f_host_rank').textContent).toBe('[]');
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });
});
