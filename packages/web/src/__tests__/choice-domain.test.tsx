// @vitest-environment jsdom
import { FormProvider, seededIdFactory, useField, useFormHandle } from '@azx-pbc/axiom-react';
import type { FormHandle, QueryDefer, ValueDisplay } from '@azx-pbc/axiom-react';
import { isRecord } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledSchema,
  FieldOption,
  OptionPage,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { useLayoutEffect } from 'react';
import type { ReactElement } from 'react';
import { HostActionsContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import type { HostActions } from '@azx-pbc/axiom-web';
import { mountControl, schemaFor, storedValue } from './control-harness.js';
import type { ControlFixture } from './control-harness.js';
import { messagesOf } from './compiled-message.js';

/**
 * A held code, an empty domain, a deprecated option and the combobox contract.
 *
 * Each case mounts the real adapter and reads the painted control, not the markup agreeing with
 * itself: a held code must not look empty, an empty domain must say so apart from loading, a
 * deprecated option stays selectable with one shared marker, and the combobox orders prefix
 * matches first with Home and End moving the active option.
 */

afterEach(cleanup);

function schemaOf(field: CompiledField, labels: Readonly<Record<string, string>>): CompiledSchema {
  return {
    schemaId: `domain_${field.fieldId}`,
    schemaVersion: 1,
    exprVersion: 1,
    fields: [field],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [{ kind: 'field', fieldId: field.fieldId, colSpan: 1 }],
      },
    ],
    messages: messagesOf({ ...labels, 'l.section': 'Record' }),
  };
}

function FieldValueReader({ fieldId }: { readonly fieldId: string }): ReactElement {
  const field = useField(fieldId);
  return <output data-testid={`value:${fieldId}`}>{JSON.stringify(field.value)}</output>;
}

function mount(
  field: CompiledField,
  initial: WireValue,
  labels: Readonly<Record<string, string>>,
  options: {
    /** The host capabilities the page supplies; absent means it supplies none. */
    readonly actions?: HostActions;
    readonly optionSources?: Readonly<Record<string, () => Promise<OptionPage>>>;
    /** The provider's display port; absent leaves the catalogue as the only formatter. */
    readonly valueDisplay?: ValueDisplay;
    /** The session handle a case reads the form summary through. */
    readonly handle?: { current: FormHandle | undefined };
    /** The host's search debounce port; absent leaves option search refused. */
    readonly defer?: QueryDefer;
  } = {},
): HTMLElement {
  const compiled = schemaOf(field, labels);
  const handle = options.handle;
  function CaptureHandle(): null {
    const captured = useFormHandle();
    useLayoutEffect(() => {
      if (handle !== undefined) handle.current = captured;
    }, [captured]);
    return null;
  }
  const { container } = render(
    <HostActionsContext.Provider value={options.actions ?? {}}>
      <FormProvider
        compiled={compiled}
        initialValues={{ [field.fieldId]: initial }}
        access={[{ fieldId: field.fieldId, access: 'read_write' }]}
        showErrors="always"
        idPrefix="domain"
        idFactory={seededIdFactory('domain')}
        {...(options.optionSources === undefined ? {} : { optionSources: options.optionSources })}
        {...(options.valueDisplay === undefined ? {} : { valueDisplay: options.valueDisplay })}
        {...(options.defer === undefined ? {} : { defer: options.defer })}
      >
        <RenderedForm fields={compiled.fields} translate={(key) => labels[key] ?? key} />
        <FieldValueReader fieldId={field.fieldId} />
        {handle === undefined ? null : <CaptureHandle />}
      </FormProvider>
    </HostActionsContext.Provider>,
  );
  return container;
}

function element<T extends Element>(container: HTMLElement, selector: string): T {
  const found = container.querySelector<T>(selector);
  if (found === null) throw new Error(`no element for ${selector}`);
  return found;
}

const PICK_LABELS: Readonly<Record<string, string>> = {
  'l.pick': 'Pick one',
  'l.a': 'Alpha',
  'l.b': 'Beta',
};

const PICK_OPTIONS: CompiledField['options'] = [
  { code: 'a', labelKey: 'l.a' },
  { code: 'b', labelKey: 'l.b' },
];

const SELECT_FIELD: CompiledField = {
  fieldId: 'f_pick',
  primitive: 'string',
  control: 'select',
  labelKey: 'l.pick',
  options: PICK_OPTIONS,
};

describe('a held code no option matches', () => {
  it('keeps a disabled selected entry in the select instead of looking empty', () => {
    const container = mount(SELECT_FIELD, 'c', PICK_LABELS);
    const select = element<HTMLSelectElement>(container, '[data-binding="f_pick"] select');
    expect(select.value).toBe('c');
    const held = select.querySelector<HTMLOptionElement>('option[value="c"]');
    if (held === null) throw new Error('the held code has no entry');
    expect(held.disabled).toBe(true);
    expect(held.textContent).toBe('c');
    const note = element<HTMLElement>(container, '[data-binding="f_pick"] [data-held-value]');
    expect(note.textContent).toBe(formCopy('en').invalidValue('Pick one'));
    // Choosing the placeholder still clears, and the record is untouched by the held entry.
    expect(JSON.parse(element(container, '[data-testid="value:f_pick"]').textContent ?? '')).toBe(
      'c',
    );
  });

  it('states the held code beside the radio group with no radio checked', () => {
    const container = mount(
      {
        fieldId: 'f_pick',
        primitive: 'string',
        control: 'radio',
        labelKey: 'l.pick',
        options: PICK_OPTIONS,
      },
      'c',
      PICK_LABELS,
    );
    const radios = [
      ...container.querySelectorAll<HTMLInputElement>(
        '[data-binding="f_pick"] input[type="radio"]',
      ),
    ];
    expect(radios).toHaveLength(2);
    expect(radios.every((radio) => !radio.checked)).toBe(true);
    expect(
      element<HTMLElement>(container, '[data-binding="f_pick"] [data-held-value]').textContent,
    ).toBe(formCopy('en').invalidValue('Pick one'));
  });

  it('leaves the combobox entry empty and states the held code below it', () => {
    const container = mount(
      {
        fieldId: 'f_pick',
        primitive: 'string',
        control: 'combobox',
        labelKey: 'l.pick',
        options: PICK_OPTIONS,
      },
      'c',
      PICK_LABELS,
    );
    const input = element<HTMLInputElement>(container, '[data-binding="f_pick"] input');
    // The typed text is a query, so the stale label must not become a filter.
    expect(input.value).toBe('');
    expect(
      element<HTMLElement>(container, '[data-binding="f_pick"] [data-held-value]').textContent,
    ).toBe(formCopy('en').invalidValue('Pick one'));
  });
});

describe('a declared duration domain', () => {
  it.each(['select', 'radio', 'combobox', 'multiselect'] as const)(
    'writes the duration value through the ordinary %s affordance',
    async (control) => {
      const user = userEvent.setup();
      const options: readonly FieldOption[] = [
        { code: 30, labelKey: 'l.a' },
        { code: 60, labelKey: 'l.b' },
      ];
      const fixture: ControlFixture =
        control === 'multiselect'
          ? {
              primitive: 'array',
              field: {
                items: { primitive: 'duration', unit: 'minutes' },
                rowKey: { mode: 'assigned' },
                options,
              },
            }
          : { primitive: 'duration', field: { unit: 'minutes', options } };
      const initial = { amount: 30, unit: 'minutes' } as const;
      const { container } = mountControl(control, fixture, {
        schema: schemaFor(control, fixture, { required: false }),
        initialValues: { f_value: control === 'multiselect' ? [initial] : initial },
        translate: (key) => PICK_LABELS[key] ?? key,
      });
      const wrapper = container.querySelector<HTMLElement>('[data-binding="f_value"]');
      if (wrapper === null) throw new Error('the duration field did not paint');

      if (control === 'select') {
        await user.selectOptions(
          within(wrapper).getByRole('combobox'),
          within(wrapper).getByRole('option', { name: 'Beta' }),
        );
      } else if (control === 'combobox') {
        await user.click(within(wrapper).getByRole('combobox'));
        await user.click(within(wrapper).getByRole('option', { name: 'Beta' }));
      } else {
        await user.click(
          within(wrapper).getByRole(control === 'radio' ? 'radio' : 'checkbox', {
            name: 'Beta',
          }),
        );
      }

      const expected = { amount: 60, unit: 'minutes' };
      expect(storedValue(container)).toEqual(
        control === 'multiselect' ? [initial, expected] : expected,
      );
      if (control === 'select') {
        const select = within(wrapper).getByRole('combobox') as HTMLSelectElement;
        expect(select.value).toBe('60');
      } else if (control === 'combobox') {
        const input = within(wrapper).getByRole('combobox') as HTMLInputElement;
        expect(input.value).toBe('Beta');
        await user.keyboard('{ArrowDown}');
        expect(
          within(wrapper).getByRole('option', { name: 'Beta' }).getAttribute('aria-selected'),
        ).toBe('true');
      } else {
        const input = within(wrapper).getByRole(control === 'radio' ? 'radio' : 'checkbox', {
          name: 'Beta',
        }) as HTMLInputElement;
        expect(input.checked).toBe(true);
      }
    },
  );

  it('keeps duration entries selected in the native multiple-choice affordance', async () => {
    const user = userEvent.setup();
    const initial = { amount: 30, unit: 'minutes' } as const;
    const container = mount(
      {
        fieldId: 'f_value',
        primitive: 'array',
        control: 'multiselect',
        labelKey: 'l.pick',
        rowKey: { mode: 'assigned' },
        items: { primitive: 'duration', unit: 'minutes' },
        options: [
          { code: 30, labelKey: 'l.a' },
          { code: 60, labelKey: 'l.b' },
        ],
      },
      [initial],
      PICK_LABELS,
      { actions: { nativeMultiSelect: true } },
    );
    const select = element<HTMLSelectElement>(container, 'select[multiple]');
    expect([...select.selectedOptions].map((option) => option.value)).toEqual(['30']);

    await user.selectOptions(select, ['30', '60']);

    expect(
      JSON.parse(element(container, '[data-testid="value:f_value"]').textContent ?? ''),
    ).toEqual([initial, { amount: 60, unit: 'minutes' }]);
    expect([...select.selectedOptions].map((option) => option.value)).toEqual(['30', '60']);
  });
});

describe('a native multiple selection replacing a choice list', () => {
  it('keeps keyboard focus on the replacement control', async () => {
    const user = userEvent.setup();
    const container = mount(
      {
        fieldId: 'f_value',
        primitive: 'array',
        control: 'multiselect',
        labelKey: 'l.pick',
        items: { primitive: 'string' },
        options: [
          {
            code: 'a',
            labelKey: 'l.a',
            availableWhen: {
              kind: 'compare',
              op: '!=',
              args: [
                { kind: 'path', path: 'f_value' },
                { kind: 'list', items: [] },
              ],
            },
          },
        ],
      },
      [],
      PICK_LABELS,
      { actions: { nativeMultiSelect: true } },
    );

    const refused = within(container).getByRole('option', { name: /^Alpha(?: |$)/u });
    refused.focus();
    await user.keyboard('{Enter}');

    const select = element<HTMLSelectElement>(container, 'select[multiple]');
    expect([...select.selectedOptions].map((option) => option.value)).toEqual(['a']);
    expect(document.activeElement).toBe(select);
  });
});

describe('a declared native multiple selection', () => {
  it('keeps an unoffered held value when a visible entry toggles', async () => {
    const user = userEvent.setup();
    const container = mount(
      {
        fieldId: 'f_value',
        primitive: 'array',
        control: 'multiselect',
        labelKey: 'l.pick',
        items: { primitive: 'string' },
        options: [{ code: 'a', labelKey: 'l.a' }],
      },
      ['held-elsewhere', 'a'],
      PICK_LABELS,
      { actions: { nativeMultiSelect: true } },
    );

    await user.deselectOptions(element<HTMLSelectElement>(container, 'select[multiple]'), ['a']);

    expect(
      JSON.parse(element(container, '[data-testid="value:f_value"]').textContent ?? ''),
    ).toEqual(['held-elsewhere']);
  });
});

describe('a field-backed native multiple selection', () => {
  function mountNative(initial: WireValue): HTMLElement {
    const field: CompiledField = {
      fieldId: 'f_pick',
      primitive: 'array',
      control: 'multiselect',
      labelKey: 'l.pick',
      items: { primitive: 'string' },
      optionSource: { kind: 'field', fieldId: 'f_source' },
    };
    const compiled = schemaOf(field, PICK_LABELS);
    const schema: CompiledSchema = {
      ...compiled,
      fields: [
        {
          fieldId: 'f_source',
          primitive: 'array',
          control: 'tags',
          labelKey: 'l.pick',
          items: { primitive: 'string' },
        },
        field,
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_source', colSpan: 1 },
            { kind: 'field', fieldId: 'f_pick', colSpan: 1 },
          ],
        },
      ],
    };
    const { container } = render(
      <HostActionsContext.Provider value={{ nativeMultiSelect: true }}>
        <FormProvider
          compiled={schema}
          initialValues={{ f_source: ['a'], f_pick: initial }}
          access={[
            { fieldId: 'f_source', access: 'read_write' },
            { fieldId: 'f_pick', access: 'read_write' },
          ]}
          idPrefix="domain"
          idFactory={seededIdFactory('domain')}
        >
          <RenderedForm fields={schema.fields} translate={(key) => PICK_LABELS[key] ?? key} />
          <FieldValueReader fieldId="f_pick" />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    return container;
  }

  it('keeps the binding id on the control a summary targets', () => {
    const container = mountNative(['a']);

    const select = element<HTMLSelectElement>(container, 'select[multiple]');
    expect([...select.selectedOptions].map((option) => option.value)).toEqual(['0']);
    expect(document.getElementById('domain-f_pick')).toBe(select);
  });

  it('keeps an unoffered held value when a visible entry toggles', async () => {
    const user = userEvent.setup();
    const container = mountNative(['held-elsewhere', 'a']);

    await user.deselectOptions(element<HTMLSelectElement>(container, 'select[multiple]'), ['0']);

    expect(
      JSON.parse(element(container, '[data-testid="value:f_pick"]').textContent ?? ''),
    ).toEqual(['held-elsewhere']);
  });
});

describe('a loaded-empty domain', () => {
  it('explains an empty select apart from the loading sentence', () => {
    const container = mount({ ...SELECT_FIELD, options: [] }, null, { 'l.pick': 'Pick one' });
    const note = element<HTMLElement>(container, '[data-binding="f_pick"] [data-empty-options]');
    expect(note.textContent).toBe(formCopy('en').emptyOptions());
    expect(note.textContent).not.toBe(formCopy('en').loadingOptions());
    expect(note.getAttribute('role')).toBe('status');
  });

  it('explains an empty radio group and an empty checkbox group', () => {
    const radio = mount(
      {
        fieldId: 'f_pick',
        primitive: 'string',
        control: 'radio',
        labelKey: 'l.pick',
        options: [],
      },
      null,
      PICK_LABELS,
    );
    expect(
      element<HTMLElement>(radio, '[data-binding="f_pick"] [data-empty-options]').textContent,
    ).toBe(formCopy('en').emptyOptions());

    const multi = mount(
      {
        fieldId: 'f_multi',
        primitive: 'array',
        control: 'multiselect',
        labelKey: 'l.multi',
        rowKey: { mode: 'assigned' },
        items: { primitive: 'string' },
        options: [],
      },
      [],
      { 'l.multi': 'Choose several' },
    );
    expect(
      element<HTMLElement>(multi, '[data-binding="f_multi"] [data-empty-options]').textContent,
    ).toBe(formCopy('en').emptyOptions());
  });

  it('explains an empty combobox domain', () => {
    const container = mount(
      {
        fieldId: 'f_pick',
        primitive: 'string',
        control: 'combobox',
        labelKey: 'l.pick',
        options: [],
      },
      null,
      PICK_LABELS,
    );
    fireEvent.focus(element<HTMLInputElement>(container, '[data-binding="f_pick"] input'));
    expect(
      element<HTMLElement>(container, '[data-binding="f_pick"] [data-empty-options]').textContent,
    ).toBe(formCopy('en').emptyOptions());
  });

  it('keeps an unresolved async page loading, not empty', async () => {
    const pending = new Promise<OptionPage>(() => {});
    const container = mount(
      {
        fieldId: 'f_slot',
        primitive: 'string',
        control: 'select',
        labelKey: 'l.slot',
        optionSource: { kind: 'host', sourceId: 's_test' },
      },
      null,
      { 'l.slot': 'Slot' },
      { optionSources: { s_test: () => pending } },
    );
    await waitFor(() => {
      expect(element<HTMLElement>(container, '[data-options-status]').textContent).toBe(
        formCopy('en').loadingOptions(),
      );
    });
    expect(element<HTMLSelectElement>(container, '[data-binding="f_slot"] select').disabled).toBe(
      true,
    );
    expect(container.querySelector('[data-empty-options]')).toBeNull();
  });

  it('explains a resolved async page with no items', async () => {
    const container = mount(
      {
        fieldId: 'f_slot',
        primitive: 'string',
        control: 'select',
        labelKey: 'l.slot',
        optionSource: { kind: 'host', sourceId: 's_test' },
      },
      null,
      { 'l.slot': 'Slot' },
      { optionSources: { s_test: async () => ({ items: [], nextCursor: null }) } },
    );
    await waitFor(() => {
      expect(container.querySelector('[data-empty-options]')).not.toBeNull();
    });
    expect(element<HTMLElement>(container, '[data-empty-options]').textContent).toBe(
      formCopy('en').emptyOptions(),
    );
    expect(container.querySelector('[data-options="failed"]')).toBeNull();
  });
});

describe('a host multiple selection with a held value outside its page', () => {
  it.each([false, true])(
    'keeps the unpainted value when a visible entry toggles with nativeMultiSelect=%s',
    async (nativeMultiSelect) => {
      const user = userEvent.setup();
      const container = mount(
        {
          fieldId: 'f_value',
          primitive: 'array',
          control: 'multiselect',
          labelKey: 'l.pick',
          items: { primitive: 'string' },
          optionSource: { kind: 'host', sourceId: 's_test' },
        },
        ['held-elsewhere', 'a'],
        PICK_LABELS,
        {
          actions: { nativeMultiSelect },
          optionSources: {
            s_test: async () => ({
              items: [{ value: 'a', labelKey: 'l.a' }],
              nextCursor: null,
            }),
          },
        },
      );

      if (nativeMultiSelect) {
        const select = element<HTMLSelectElement>(container, 'select[multiple]');
        await waitFor(() => expect(select.options).toHaveLength(1));
        await user.deselectOptions(select, ['0']);
      } else {
        const offered = await waitFor(() =>
          within(container).getByRole('checkbox', { name: 'Alpha' }),
        );
        await user.click(offered);
      }

      expect(
        JSON.parse(element(container, '[data-testid="value:f_value"]').textContent ?? ''),
      ).toEqual(['held-elsewhere']);
    },
  );
});

describe('a held host choice on an incomplete domain', () => {
  const HOST_SELECT: CompiledField = {
    fieldId: 'f_pick',
    primitive: 'string',
    control: 'select',
    labelKey: 'l.pick',
    optionSource: { kind: 'host', sourceId: 's_test' },
  };

  function paintedLabels(container: HTMLElement): readonly string[] {
    return [
      ...container.querySelectorAll<HTMLOptionElement>('[data-binding="f_pick"] select option'),
    ].map((option) => option.textContent ?? '');
  }

  it.each([
    [
      'a further page remains',
      { items: [{ value: 'a', labelKey: 'l.a' }], nextCursor: 'page-2' } satisfies OptionPage,
    ],
    [
      'the host states a bounded page',
      {
        items: [{ value: 'a', labelKey: 'l.a' }],
        nextCursor: null,
        domainComplete: false,
      } satisfies OptionPage,
    ],
  ] as const)(
    'keeps the unloaded held choice painted and the form submittable while %s',
    async (_name, page) => {
      const handle: { current: FormHandle | undefined } = { current: undefined };
      const container = mount(HOST_SELECT, 'held-elsewhere', PICK_LABELS, {
        optionSources: { s_test: async () => page },
        handle,
      });
      await waitFor(() => expect(paintedLabels(container)).toContain('Alpha'));

      expect(paintedLabels(container)).toContain('held-elsewhere');
      const select = element<HTMLSelectElement>(container, '[data-binding="f_pick"] select');
      expect(select.options[select.selectedIndex]?.textContent).toBe('held-elsewhere');
      expect(handle.current?.getState().verdict).toBe('SUBMIT');
      expect(handle.current?.getState().blockers).toEqual([]);
      expect(handle.current?.getState().errors).toEqual([]);
      expect(handle.current?.getField('f_pick').invalidValue).toBeUndefined();
    },
  );

  const EMPTY_INCOMPLETE: OptionPage = {
    items: [],
    nextCursor: null,
    domainComplete: false,
  };

  const immediateDefer: QueryDefer = (callback) => {
    callback();
    return () => undefined;
  };

  it.each(['select', 'radio'] as const)(
    'paints the held choice without an empty answer when an incomplete %s page is empty',
    async (control) => {
      let calls = 0;
      const handle: { current: FormHandle | undefined } = { current: undefined };
      const container = mount({ ...HOST_SELECT, control }, 'held-elsewhere', PICK_LABELS, {
        optionSources: {
          s_test: async () => {
            calls += 1;
            return EMPTY_INCOMPLETE;
          },
        },
        handle,
      });
      await waitFor(() => {
        expect(calls).toBe(1);
        expect(element(container, '[data-options-status]').textContent).toBe('');
        if (control === 'select') {
          const select = element<HTMLSelectElement>(container, '[data-binding="f_pick"] select');
          expect(select.options[select.selectedIndex]?.textContent).toBe('held-elsewhere');
        } else {
          const radios = [...container.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
          expect(radios).toHaveLength(1);
          expect(radios[0]?.checked).toBe(true);
          expect(radios[0]?.value).toBe('held-elsewhere');
        }
      });
      expect(container.querySelector('[data-empty-options]')).toBeNull();
      expect(handle.current?.getState().verdict).toBe('SUBMIT');
      expect(handle.current?.getState().blockers).toEqual([]);
    },
  );

  it.each(['select', 'radio'] as const)(
    'still states an empty complete %s domain when no held fallback is painted',
    async (control) => {
      const container = mount({ ...HOST_SELECT, control }, null, PICK_LABELS, {
        optionSources: { s_test: async () => ({ items: [], nextCursor: null }) },
      });
      await waitFor(() => {
        expect(container.querySelector('[data-empty-options]')?.textContent).toBe(
          formCopy('en').emptyOptions(),
        );
      });
      expect(container.querySelectorAll('input[type="radio"]')).toHaveLength(0);
    },
  );

  it('paints a held value on an empty incomplete search domain without an empty answer', async () => {
    let calls = 0;
    const container = mount(
      { ...HOST_SELECT, control: 'combobox' },
      'held-elsewhere',
      PICK_LABELS,
      {
        defer: immediateDefer,
        optionSources: {
          s_test: async () => {
            calls += 1;
            return EMPTY_INCOMPLETE;
          },
        },
      },
    );
    const input = element<HTMLInputElement>(container, '[data-binding="f_pick"] input');
    await waitFor(() => {
      expect(calls).toBe(1);
      expect(element(container, '[data-options-status]').textContent).toBe('');
      expect(input.value).toBe('held-elsewhere');
    });
    expect(container.querySelector('[data-empty-options]')).toBeNull();

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'zzz' } });
    await waitFor(() => {
      expect(calls).toBe(2);
      expect(element(container, '[data-options-status]').textContent).toBe('');
      expect(container.querySelector('[data-empty-options]')?.textContent).toBe(
        formCopy('en').noMatches(),
      );
    });
    expect(JSON.parse(element(container, '[data-testid="value:f_pick"]').textContent ?? '')).toBe(
      'held-elsewhere',
    );

    fireEvent.keyDown(input, { key: 'Escape' });
    await waitFor(() => {
      expect(calls).toBe(3);
      expect(element(container, '[data-options-status]').textContent).toBe('');
      expect(input.value).toBe('held-elsewhere');
    });
    expect(container.querySelector('[data-empty-options]')).toBeNull();
  });

  it('still states an empty complete search domain when no held value is retained', async () => {
    const container = mount({ ...HOST_SELECT, control: 'combobox' }, null, PICK_LABELS, {
      defer: immediateDefer,
      optionSources: { s_test: async () => ({ items: [], nextCursor: null }) },
    });
    await waitFor(() => {
      expect(container.querySelector('[data-empty-options]')?.textContent).toBe(
        formCopy('en').emptyOptions(),
      );
    });
  });

  it('withdraws the choice and blocks the form once the complete domain omits it', async () => {
    const handle: { current: FormHandle | undefined } = { current: undefined };
    const container = mount(HOST_SELECT, 'held-elsewhere', PICK_LABELS, {
      optionSources: {
        s_test: async () => ({ items: [{ value: 'a', labelKey: 'l.a' }], nextCursor: null }),
      },
      handle,
    });
    await waitFor(() => {
      expect(paintedLabels(container)).toContain('Alpha');
      expect(paintedLabels(container)).not.toContain('held-elsewhere');
    });

    expect(handle.current?.getState().verdict).toBe('BLOCKED');
    expect(
      handle.current?.getState().blockers.some((blocker) => blocker.kind === 'invalidOption'),
    ).toBe(true);
    expect(handle.current?.getField('f_pick').invalidValue).toBe('held-elsewhere');
    expect(JSON.parse(element(container, '[data-testid="value:f_pick"]').textContent ?? '')).toBe(
      'held-elsewhere',
    );
  });
});

describe('a host option label the provider formats', () => {
  const DURATION_DOMAIN: CompiledField = {
    fieldId: 'f_pick',
    primitive: 'array',
    control: 'multiselect',
    labelKey: 'l.pick',
    items: { primitive: 'duration' },
    optionSource: { kind: 'host', sourceId: 's_pick' },
  };

  it('prefers the provider port and keeps the catalogue beneath it', async () => {
    const container = mount(DURATION_DOMAIN, [], PICK_LABELS, {
      optionSources: {
        s_pick: async () => ({
          items: [
            { value: { amount: 30, unit: 'minutes' }, labelKey: '' },
            { value: { amount: 60, unit: 'minutes' }, labelKey: '' },
            { value: { amount: 90, unit: 'minutes' }, labelKey: 'l.a' },
          ],
          nextCursor: null,
        }),
      },
      valueDisplay: (value, primitive) =>
        primitive === 'duration' && isRecord(value) && value['amount'] === 30
          ? 'Half an hour'
          : undefined,
    });

    // The port words the option it answers; the catalogue words the next one in the locale's own
    // measure; and the artifact's label still wins over either.
    expect(await within(container).findByRole('checkbox', { name: 'Half an hour' })).toBeTruthy();
    expect(within(container).getByRole('checkbox', { name: '60 minutes' })).toBeTruthy();
    expect(within(container).getByRole('checkbox', { name: 'Alpha' })).toBeTruthy();
  });
});

describe('a host option code stated as a DOM value', () => {
  const STRING_RADIO: CompiledField = {
    fieldId: 'f_pick',
    primitive: 'string',
    control: 'radio',
    labelKey: 'l.pick',
    optionSource: { kind: 'host', sourceId: 's_pick' },
  };
  const DURATION_RADIO: CompiledField = {
    fieldId: 'f_pick',
    primitive: 'duration',
    control: 'radio',
    labelKey: 'l.pick',
    unit: 'minutes',
    optionSource: { kind: 'host', sourceId: 's_pick' },
  };

  function hostSource(values: readonly WireValue[]): {
    readonly s_pick: () => Promise<OptionPage>;
  } {
    return {
      s_pick: async () => ({
        items: values.map((value, index) => ({ value, labelKey: `l.${String(index)}` })),
        nextCursor: null,
      }),
    };
  }

  function radios(container: HTMLElement): readonly HTMLInputElement[] {
    return within(container).getAllByRole<HTMLInputElement>('radio');
  }

  it('states a primitive code as the text the record holds', async () => {
    const container = mount(STRING_RADIO, null, PICK_LABELS, {
      optionSources: hostSource(['a', 'b']),
    });
    await waitFor(() => expect(radios(container)).toHaveLength(2));
    expect(radios(container).map((radio) => radio.value)).toEqual(['a', 'b']);
  });

  it('states a structured code by its canonical wire text rather than [object Object]', async () => {
    const user = userEvent.setup();
    const container = mount(DURATION_RADIO, null, PICK_LABELS, {
      // The second record states its members in the other order: canonical text sorts members
      // rather than depending on the host's insertion order.
      optionSources: hostSource([
        { amount: 30, unit: 'minutes' },
        { unit: 'minutes', amount: 60 },
      ]),
    });
    await waitFor(() => expect(radios(container)).toHaveLength(2));
    const entries = radios(container);
    expect(entries.map((radio) => radio.value)).toEqual([
      '{"amount":30,"unit":"minutes"}',
      '{"amount":60,"unit":"minutes"}',
    ]);

    const second = entries[1];
    if (second === undefined) throw new Error('the second structured entry has no radio');
    await user.click(second);

    // The code is a DOM hook only: the press still writes the structured value itself.
    expect(
      JSON.parse(element(container, '[data-testid="value:f_pick"]').textContent ?? ''),
    ).toEqual({ amount: 60, unit: 'minutes' });
  });
});

describe('a deprecated option', () => {
  const deprecated: CompiledField = {
    ...SELECT_FIELD,
    options: [
      { code: 'a', labelKey: 'l.a' },
      { code: 'b', labelKey: 'l.b', deprecated: true },
    ],
  };

  it('marks the deprecated select option without disabling it', () => {
    const container = mount(deprecated, 'a', PICK_LABELS);
    const options = [
      ...container.querySelectorAll<HTMLOptionElement>('[data-binding="f_pick"] select option'),
    ];
    const marked = options.find((option) => option.value === 'b');
    if (marked === undefined) throw new Error('the deprecated option is missing');
    expect(marked.textContent).toBe(`Beta${formCopy('en').deprecatedSuffix()}`);
    expect(marked.disabled).toBe(false);
  });

  it('marks the deprecated radio and keeps it selectable', () => {
    const container = mount({ ...deprecated, control: 'radio' }, 'a', PICK_LABELS);
    expect(screen.getByText(`Beta${formCopy('en').deprecatedSuffix()}`)).toBeDefined();
    fireEvent.click(element<HTMLInputElement>(container, 'input[type="radio"][value="b"]'));
    expect(JSON.parse(element(container, '[data-testid="value:f_pick"]').textContent ?? '')).toBe(
      'b',
    );
  });

  it('marks the deprecated combobox and checkbox entries', () => {
    const combo = mount({ ...deprecated, control: 'combobox' }, 'a', PICK_LABELS);
    fireEvent.focus(element<HTMLInputElement>(combo, '[data-binding="f_pick"] input'));
    const items = [
      ...combo.querySelectorAll<HTMLElement>('[data-binding="f_pick"] [role="option"]'),
    ];
    expect(items.map((item) => item.textContent)).toEqual([
      'Alpha',
      `Beta${formCopy('en').deprecatedSuffix()}`,
    ]);

    const multi = mount(
      {
        fieldId: 'f_multi',
        primitive: 'array',
        control: 'multiselect',
        labelKey: 'l.multi',
        rowKey: { mode: 'assigned' },
        items: { primitive: 'string' },
        options: [
          { code: 'a', labelKey: 'l.a' },
          { code: 'b', labelKey: 'l.b', deprecated: true },
        ],
      },
      [],
      { 'l.multi': 'Choose several', 'l.a': 'Alpha', 'l.b': 'Beta' },
    );
    expect(element<HTMLElement>(multi, '[data-binding="f_multi"]').textContent).toContain(
      `Beta${formCopy('en').deprecatedSuffix()}`,
    );
    const boxes = [
      ...multi.querySelectorAll<HTMLInputElement>(
        '[data-binding="f_multi"] input[type="checkbox"]',
      ),
    ];
    expect(boxes.every((box) => !box.disabled)).toBe(true);
  });
});

describe('the combobox contract', () => {
  const ORDER_FIELD: CompiledField = {
    fieldId: 'f_pick',
    primitive: 'string',
    control: 'combobox',
    labelKey: 'l.pick',
    options: [
      { code: 'x', labelKey: 'l.banana' },
      { code: 'y', labelKey: 'l.anna' },
    ],
  };
  const ORDER_LABELS = { 'l.pick': 'Pick one', 'l.banana': 'Banana', 'l.anna': 'Anna' };

  it('states the filter plus Enter contract in one sentence', () => {
    const container = mount(ORDER_FIELD, null, ORDER_LABELS);
    const input = element<HTMLInputElement>(container, '[data-binding="f_pick"] input');
    const hintId = `${input.id}-combobox-hint`;
    expect((input.getAttribute('aria-describedby') ?? '').split(' ')).toContain(hintId);
    expect(element<HTMLElement>(container, `#${hintId}`).textContent).toBe(
      formCopy('en').comboboxHint(),
    );
  });

  it('orders prefix matches before substring matches and still commits on Enter', () => {
    const container = mount(ORDER_FIELD, null, ORDER_LABELS);
    const input = element<HTMLInputElement>(container, '[data-binding="f_pick"] input');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'an' } });
    const items = [
      ...container.querySelectorAll<HTMLElement>('[data-binding="f_pick"] [role="option"]'),
    ];
    // Both labels contain "an", but only Anna starts with it.
    expect(items.map((item) => item.textContent)).toEqual(['Anna', 'Banana']);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(JSON.parse(element(container, '[data-testid="value:f_pick"]').textContent ?? '')).toBe(
      'y',
    );
  });

  it('moves the active option with Home and End', () => {
    const container = mount(
      {
        fieldId: 'f_pick',
        primitive: 'string',
        control: 'combobox',
        labelKey: 'l.pick',
        options: [
          { code: 'a', labelKey: 'l.a' },
          { code: 'b', labelKey: 'l.b' },
          { code: 'c', labelKey: 'l.c' },
        ],
      },
      null,
      { ...PICK_LABELS, 'l.c': 'Gamma' },
    );
    const input = element<HTMLInputElement>(container, '[data-binding="f_pick"] input');
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'End' });
    expect(input.getAttribute('aria-activedescendant')).toBe(`${input.id}-option-2`);
    fireEvent.keyDown(input, { key: 'Home' });
    expect(input.getAttribute('aria-activedescendant')).toBe(`${input.id}-option-0`);
  });
});

describe('the choice copy across locales', () => {
  const LOCALES = ['en', 'es', 'pt', 'fr', 'ar'] as const;

  it('carries the new sentences in every fixture locale, apart from loading', () => {
    for (const locale of LOCALES) {
      const copy = formCopy(locale);
      expect(copy.emptyOptions().length).toBeGreaterThan(0);
      expect(copy.deprecatedSuffix().length).toBeGreaterThan(0);
      expect(copy.comboboxHint().length).toBeGreaterThan(0);
      expect(copy.emptyOptions()).not.toBe(copy.loadingOptions());
    }
    expect(formCopy('es').deprecatedSuffix()).not.toBe(formCopy('en').deprecatedSuffix());
    expect(formCopy('fr').deprecatedSuffix()).not.toBe(formCopy('en').deprecatedSuffix());
    expect(formCopy('ar').deprecatedSuffix()).not.toBe(formCopy('en').deprecatedSuffix());
  });
});

describe('host-sourced radio and rating controls', () => {
  it.each(['radio', 'rating'] as const)(
    'renders interactive radios for an all-available host-sourced %s without an external label',
    async (control) => {
      const fixture: ControlFixture = {
        primitive: control === 'rating' ? 'integer' : 'string',
        field: { optionSource: { kind: 'host', sourceId: 's_modes' } },
      };
      const items =
        control === 'rating'
          ? [
              { value: 1, labelKey: 'l.a' },
              { value: 2, labelKey: 'l.b' },
            ]
          : [
              { value: 'std', labelKey: 'l.a' },
              { value: 'exp', labelKey: 'l.b' },
            ];
      const { container } = mountControl(control, fixture, {
        initialValues: { f_value: null },
        translate: (key) => ({ 'l.a': 'Standard', 'l.b': 'Express' })[key] ?? key,
        optionSources: {
          s_modes: async (): Promise<OptionPage> => ({ items, nextCursor: null }),
        },
      });
      await waitFor(() => {
        expect(screen.getAllByRole('radio')).toHaveLength(2);
      });
      // Legend names the group; no dangling external `<label htmlFor>` exists.
      expect(container.querySelector('[data-binding="f_value"] > label')).toBeNull();
      expect(container.querySelector('[data-readonly="f_value"]')).toBeNull();
      if (control === 'rating') {
        expect(container.querySelectorAll('.ax-rating-star')).toHaveLength(2);
      }

      fireEvent.click(screen.getByRole('radio', { name: 'Express' }));
      expect(storedValue(container)).toBe(control === 'rating' ? 2 : 'exp');
    },
  );

  it.each(['radio', 'rating'] as const)(
    'paints an unavailable host-sourced %s option through the pressable choice list without a clear placeholder',
    async (control) => {
      const user = userEvent.setup();
      const fixture: ControlFixture = {
        primitive: control === 'rating' ? 'integer' : 'string',
        field: { optionSource: { kind: 'host', sourceId: 's_modes' } },
      };
      const items =
        control === 'rating'
          ? [
              { value: 1, labelKey: 'l.a' },
              { value: 2, labelKey: 'l.b', available: false },
            ]
          : [
              { value: 'std', labelKey: 'l.a' },
              { value: 'exp', labelKey: 'l.b', available: false },
            ];
      const { container } = mountControl(control, fixture, {
        schema: schemaFor(control, fixture, { required: false }),
        initialValues: { f_value: null },
        translate: (key) => ({ 'l.a': 'Standard', 'l.b': 'Express' })[key] ?? key,
        optionSources: {
          s_modes: async (): Promise<OptionPage> => ({ items, nextCursor: null }),
        },
      });
      await waitFor(() => {
        expect(within(container).getAllByRole('option')).toHaveLength(2);
      });
      const refused = within(container).getByRole('option', { name: /^Express /u });
      expect(refused.getAttribute('aria-disabled')).toBe('true');
      expect(refused.hasAttribute('disabled')).toBe(false);
      await user.click(refused);
      expect(storedValue(container)).toBe(control === 'rating' ? 2 : 'exp');
    },
  );
});
