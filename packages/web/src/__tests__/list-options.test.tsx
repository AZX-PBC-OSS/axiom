// @vitest-environment jsdom
import { FormProvider, seededIdFactory, useField } from '@azx-pbc/axiom-react';
import type { CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { RenderedForm } from '@azx-pbc/axiom-web';

/**
 * `rank` and `tags` paint their declared domain.
 *
 * They used to fall through to a comma-separated text box even when the field declared options
 * or another field's recorded array as its source. A real domain is a multi-selection, and a
 * ranking is the order on screen: a native multi-select reports membership, not order, so the
 * ranking writes the sequence the user moved into.
 */

afterEach(cleanup);

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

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
};

/** What the component's `translate` prop returns; the test reads the rendered label, not the key. */
const LABELS: Readonly<Record<string, string>> = {
  'l.a': 'Cheddar',
  'l.b': 'Brie',
  'l.five_min': 'Five minutes',
  'l.ten_min': 'Ten minutes',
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
];

/** The stored value, so a test reads the record rather than the markup that agrees with it. */
function RankProbe({ fieldId }: { readonly fieldId: string }): ReactElement {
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
      }}
      access={ACCESS}
      idPrefix="lists"
      idFactory={seededIdFactory('lists')}
    >
      <RenderedForm fields={DOCUMENT.fields} translate={translate} />
      <RankProbe fieldId="f_rank" />
      <RankProbe fieldId="f_rank_async" />
      <RankProbe fieldId="f_rank_duration" />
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
