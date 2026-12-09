// @vitest-environment jsdom
import { act, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  CompiledRule,
  CompiledSchema,
  ExprNode,
  FieldOption,
  OptionPage,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { FormProvider } from '@azx-pbc/axiom-react';
import type { OptionLoader, WriteProposal } from '@azx-pbc/axiom-react';
import { renderToString } from 'react-dom/server';
import { RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import {
  CHOICE_FIELDS,
  mountChoice,
  mountControl,
  schemaFor,
  slotSources,
  storedChoice,
  storedValue,
} from './control-harness.js';
import type { AccessSpelling, ControlFixture } from './control-harness.js';

/**
 * A field whose offered codes the record refuses, `ENGINE-7.1.7`, `RULES-7.1.4`.
 *
 * A native `<select>` and a native radio express "unavailable" by refusing the choice, which is
 * the one thing this capability must not do: the reason has to be readable at the option, and
 * pressing the option has to reach the session so a host can stage the alternative it suggests.
 * These cases drive the painted list as a reader does — Tab, the arrow keys, Enter, Space and a
 * pointer — and read the record through the binding, never through the markup that agrees with it.
 */

afterEach(cleanup);

const LABELS: Readonly<Record<string, string>> = {
  'l.section': 'Options',
  'l.value': 'Choice',
  'l.a': 'Alpha',
  'l.b': 'Beta',
  'l.cpu': 'CPU',
  'l.ram': 'Memory',
  'l.ram_hint': 'What ships with the record',
  'l.cpu24': '24-core',
  'l.cpu40': '40-core',
  'l.ram64': '64 GB',
  'l.ram128': '128 GB',
  'l.slot': 'Slot',
  'l.slot_a': 'Morning',
  'l.slot_b': 'Midday',
  'l.slot_c': 'Evening',
  'l.box': 'Extras',
  'l.box_a': 'Bag',
  'l.box_b': 'Seat',
  'l.box_c': 'Cargo',
  'l.flag': 'Airport',
  'l.shipping': 'Shipping',
  'l.carrier': 'Carrier',
  'l.pickup': 'Pick up',
  'm.slot_reason': 'Midday is fully booked',
  'm.carrier_reason': 'No carrier reaches the airport',
  'm.memory_fails': 'Use the standard memory',
};

/** The host's message formatter: labels by key, and the one reason that states a parameter. */
function translate(key: string, params?: Readonly<Record<string, WireValue>>): string {
  if (key === 'm.ram_reason') return `128 GB needs the ${String(params?.['cpu'] ?? '')} CPU`;
  return LABELS[key] ?? key;
}

/** The access list a case grants, defaulting every other field to a writable one. */
function accessOf(
  overrides: Readonly<Record<string, AccessSpelling>>,
): readonly { readonly fieldId: string; readonly access: AccessSpelling }[] {
  return CHOICE_FIELDS.map((fieldId) => ({ fieldId, access: overrides[fieldId] ?? 'read_write' }));
}

/** One field's painted wrapper, which carries the binding the session gave it. */
function wrapperOf(fieldId: string): HTMLElement {
  const wrapper = document.querySelector<HTMLElement>(`[data-binding="${fieldId}"]`);
  if (wrapper === null) throw new Error(`${fieldId} painted no wrapper`);
  return wrapper;
}

/** One field's choice list. Absent when the field paints the affordance its declaration names. */
function listOf(fieldId: string): HTMLElement {
  const list = wrapperOf(fieldId).querySelector<HTMLElement>('[role="listbox"]');
  if (list === null) throw new Error(`${fieldId} paints no choice list`);
  return list;
}

/** Every entry of a list, in the order it is painted. */
function entriesOf(fieldId: string): readonly HTMLElement[] {
  return [...listOf(fieldId).querySelectorAll<HTMLElement>('[role="option"]')];
}

/** A literal readable by the accessible-name matcher, so a label is not read as a pattern. */
function quoted(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/**
 * The entry the accessible name starts with `label`, read by role inside its list.
 *
 * A refused or undetermined code carries its reason in the same name, so the assertion is on the
 * entry the reader would address by its label rather than on a name that is the label alone.
 */
function optionNamed(scope: HTMLElement, label: string): HTMLElement {
  return within(scope).getByRole('option', {
    name: new RegExp(`^${quoted(label)}(?: |$)`, 'u'),
  });
}

function entryNamed(fieldId: string, label: string): HTMLElement {
  return optionNamed(listOf(fieldId), label);
}

/** The accessible names of a list's entries, in the order they are painted. */
function namesOf(fieldId: string): readonly string[] {
  return entriesOf(fieldId).map((entry) => {
    const labelledBy = entry.getAttribute('aria-labelledby');
    if (labelledBy === null) return '';
    return labelledBy
      .split(' ')
      .filter((id) => id !== '')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');
  });
}

/** The sentence one entry paints beside its label, which its accessible name also carries. */
function reasonOf(entry: HTMLElement): string {
  return entry.querySelector<HTMLElement>('[data-option-reason]')?.textContent ?? '';
}

/** The rules a case adds to the choice document: one requirement and one failure. */
function errorsFor(fieldId: string): readonly CompiledRule[] {
  const path: ExprNode = { kind: 'path', path: fieldId };
  return [
    {
      ruleId: `r_${fieldId}_required`,
      kind: 'required',
      scope: 'field',
      fieldId,
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
    {
      ruleId: `r_${fieldId}_fails`,
      kind: 'validate',
      scope: 'field',
      fieldId,
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.memory_fails',
      expr: {
        kind: 'compare',
        op: '==',
        args: [path, { kind: 'literal', domain: 'string', value: 'r64' }],
      },
    },
  ];
}

/** Waits for a field's list to be painted, which happens once a page has resolved. */
async function listPainted(fieldId: string): Promise<void> {
  await waitFor(() => {
    expect(wrapperOf(fieldId).querySelector('[role="listbox"]')).not.toBeNull();
  });
}

/** Flushes the page machine's loader promise and the derivation its answer publishes. */
async function settleOptions(): Promise<void> {
  await act(async () => {
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
  });
}

describe('a choice field whose record refuses an offered code', () => {
  it('paints the choice list exactly while a code may not be chosen', async () => {
    const user = userEvent.setup();
    mountChoice({ initialValues: { f_cpu: 'r24', f_ram: 'r64' }, translate });

    // The larger memory is refused while the smaller CPU is chosen, so the list is painted in
    // declaration order, under the label the artifact declared.
    expect(namesOf('f_ram')).toEqual([
      'Choose an option…',
      '64 GB',
      '128 GB 128 GB needs the 40-core CPU',
    ]);

    // One write to the field the condition reads moves the affinity back to the declaration's own
    // select, and back again: the answer is the record's, not the artifact's.
    const driver = wrapperOf('f_cpu').querySelector('select') as HTMLSelectElement;
    await user.selectOptions(driver, 'r40');
    expect(wrapperOf('f_ram').querySelector('[role="listbox"]')).toBeNull();
    expect(document.activeElement).toBe(driver);
    expect(wrapperOf('f_ram').querySelector('select')).not.toBeNull();

    await user.selectOptions(
      wrapperOf('f_cpu').querySelector('select') as HTMLSelectElement,
      'r24',
    );
    expect(wrapperOf('f_ram').querySelector('[role="listbox"]')).not.toBeNull();
  });

  it.each(['radio', 'combobox'] as const)(
    'paints and activates a declared unavailable %s option',
    async (control) => {
      const user = userEvent.setup();
      const fixture: ControlFixture = {
        primitive: 'string',
        field: {
          options: [
            {
              code: 'a',
              labelKey: 'l.a',
              availableWhen: { kind: 'literal', domain: 'boolean', value: false },
            },
          ],
        },
      };
      const { container } = mountControl(control, fixture, {
        schema: schemaFor(control, fixture, { required: false }),
        initialValues: { f_value: null },
        translate: (key) => LABELS[key] ?? key,
      });

      const refused = optionNamed(container, 'Alpha');
      expect(refused.getAttribute('aria-disabled')).toBe('true');
      expect(refused.hasAttribute('disabled')).toBe(false);
      await user.click(refused);
      expect(storedValue(container)).toBe('a');
    },
  );

  it.each(['select', 'radio'] as const)(
    'writes a refused boolean %s code as the boolean the record holds',
    async (control) => {
      const user = userEvent.setup();
      const fixture: ControlFixture = {
        primitive: 'boolean',
        field: {
          options: [
            { code: 'true', labelKey: 'l.a' },
            {
              code: 'false',
              labelKey: 'l.b',
              availableWhen: { kind: 'literal', domain: 'boolean', value: false },
            },
          ],
        },
      };
      const { container } = mountControl(control, fixture, {
        schema: schemaFor(control, fixture, { required: false }),
        initialValues: { f_value: null },
        translate: (key) => LABELS[key] ?? key,
      });

      const refused = optionNamed(container, 'Beta');
      expect(refused.getAttribute('aria-disabled')).toBe('true');
      await user.click(refused);
      expect(storedValue(container)).toBe(false);
      expect(refused.getAttribute('aria-selected')).toBe('true');

      if (control === 'select') {
        await user.click(within(container).getByRole('option', { name: 'Choose an option…' }));
        expect(storedValue(container)).toBe(null);
      }
    },
  );

  it.each(['select', 'multiselect'] as const)(
    'writes a refused duration %s code as a duration in the declared unit',
    async (control) => {
      const user = userEvent.setup();
      const options: readonly FieldOption[] = [
        { code: 30, labelKey: 'l.a' },
        {
          code: 60,
          labelKey: 'l.b',
          availableWhen: { kind: 'literal', domain: 'boolean', value: false },
        },
      ];
      const fixture: ControlFixture =
        control === 'select'
          ? { primitive: 'duration', field: { unit: 'minutes', options } }
          : {
              primitive: 'array',
              field: {
                items: { primitive: 'duration', unit: 'minutes' },
                rowKey: { mode: 'assigned' },
                options,
              },
            };
      const initial = { amount: 30, unit: 'minutes' } as const;
      const { container } = mountControl(control, fixture, {
        schema: schemaFor(control, fixture, { required: false }),
        initialValues: { f_value: control === 'select' ? initial : [initial] },
        translate: (key) => LABELS[key] ?? key,
      });

      const refused = optionNamed(container, 'Beta');
      await user.click(refused);
      const expected = { amount: 60, unit: 'minutes' };
      expect(storedValue(container)).toEqual(control === 'select' ? expected : [initial, expected]);
      expect(refused.getAttribute('aria-selected')).toBe('true');
    },
  );

  it('keeps keyboard focus on the control when a write retires the choice list', async () => {
    const user = userEvent.setup();
    const fixture: ControlFixture = {
      primitive: 'string',
      field: {
        options: [
          {
            code: 'a',
            labelKey: 'l.a',
            availableWhen: {
              kind: 'compare',
              op: '==',
              args: [
                { kind: 'path', path: 'f_value' },
                { kind: 'literal', domain: 'string', value: 'a' },
              ],
            },
          },
          { code: 'b', labelKey: 'l.b' },
        ],
      },
    };
    const { container } = mountControl('select', fixture, {
      schema: schemaFor('select', fixture, { required: false }),
      initialValues: { f_value: 'b' },
      translate: (key) => LABELS[key] ?? key,
    });

    const refused = optionNamed(container, 'Alpha');
    refused.focus();
    await user.keyboard('{Enter}');

    expect(storedValue(container)).toBe('a');
    const select = within(container).getByRole('combobox');
    expect(document.activeElement).toBe(select);
  });

  it('moves through every entry with the arrows, Home and End, and stops at the ends', async () => {
    const user = userEvent.setup();
    mountChoice({ initialValues: { f_cpu: 'r24', f_ram: 'r64' }, translate });

    // Tab reaches the list's one tab stop, which is the entry the record holds.
    await user.tab();
    await user.tab();
    expect(document.activeElement).toBe(entryNamed('f_ram', '64 GB'));

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(entryNamed('f_ram', '128 GB'));
    // The refused entry is reachable and focusable: that is how its reason is read.
    expect(entryNamed('f_ram', '128 GB').getAttribute('aria-disabled')).toBe('true');

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(entryNamed('f_ram', '128 GB'));

    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(entryNamed('f_ram', 'Choose an option…'));

    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(entryNamed('f_ram', 'Choose an option…'));

    await user.keyboard('{End}');
    expect(document.activeElement).toBe(entryNamed('f_ram', '128 GB'));

    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(entryNamed('f_ram', '64 GB'));
  });

  it('does not treat arrow movement inside the list as leaving the field', async () => {
    const user = userEvent.setup();
    const fixture: ControlFixture = {
      primitive: 'string',
      field: {
        options: [
          { code: 'a', labelKey: 'l.a' },
          {
            code: 'b',
            labelKey: 'l.b',
            availableWhen: { kind: 'literal', domain: 'boolean', value: false },
          },
        ],
      },
    };
    const { container } = mountControl('select', fixture, {
      schema: schemaFor('select', fixture),
      initialValues: { f_value: null },
      showErrors: 'touched',
      translate: (key) => LABELS[key] ?? key,
    });

    const first = optionNamed(container, 'Choose an option…');
    first.focus();
    await user.keyboard('{ArrowDown}');

    expect(document.activeElement).toBe(optionNamed(container, 'Alpha'));
    expect(container.querySelector('.ax-error')).toBeNull();

    await user.tab();
    expect(container.querySelector('.ax-error')?.textContent).toContain('Choice is required');
  });

  it('writes the refused code on Enter and on Space, exactly as a pointer does', async () => {
    const user = userEvent.setup();
    const { container } = mountChoice({
      initialValues: { f_cpu: 'r24', f_ram: 'r64' },
      translate,
    });

    await user.tab();
    await user.tab();
    await user.keyboard('{ArrowDown}{Enter}');
    // The store decides what the write does; without a host interceptor it commits, and the
    // record keeps the refused code rather than the engine clearing it.
    expect(storedChoice(container, 'f_ram')).toBe('r128');
    expect(entryNamed('f_ram', '128 GB').getAttribute('aria-selected')).toBe('true');

    await user.keyboard('{ArrowUp}');
    await user.keyboard(' ');
    expect(storedChoice(container, 'f_ram')).toBe('r64');
    expect(entryNamed('f_ram', '64 GB').getAttribute('aria-selected')).toBe('true');

    // The list keeps the select's no-choice entry, so gaining an availability answer does not
    // cost the field its ability to be cleared.
    await user.keyboard('{Home} ');
    expect(storedChoice(container, 'f_ram')).toBe(null);
    expect(entryNamed('f_ram', 'Choose an option…').getAttribute('aria-selected')).toBe('true');

    await user.keyboard('{ArrowDown}{ArrowDown} ');
    expect(storedChoice(container, 'f_ram')).toBe('r128');
    expect(entryNamed('f_ram', '128 GB').getAttribute('aria-selected')).toBe('true');
  });

  it('states the reason on the entry and never sets the HTML disabled attribute', () => {
    mountChoice({ initialValues: { f_cpu: 'r24', f_ram: 'r64' }, translate });
    const refused = entryNamed('f_ram', '128 GB');

    expect(refused.getAttribute('aria-disabled')).toBe('true');
    expect(refused.hasAttribute('disabled')).toBe(false);
    expect(refused.getAttribute('aria-selected')).toBe('false');
    // The reason is the artifact's key with the declaration's parameter, resolved by the host.
    expect(reasonOf(refused)).toBe('128 GB needs the 40-core CPU');
    // An entry the record offers carries neither a refusal nor a description it does not need.
    const offered = entryNamed('f_ram', '64 GB');
    expect(offered.getAttribute('aria-disabled')).toBeNull();
    expect(offered.hasAttribute('aria-describedby')).toBe(false);
  });

  it('hands a refused press to the host, which stages it instead of committing', async () => {
    const user = userEvent.setup();
    const proposals: WriteProposal[] = [];
    const { container } = mountChoice({
      initialValues: { f_cpu: 'r24', f_ram: 'r64' },
      translate,
      onWriteProposed: (proposal) => proposals.push(proposal),
    });

    await user.click(entryNamed('f_ram', '128 GB'));

    expect(proposals).toHaveLength(1);
    const proposal = proposals[0];
    expect(proposal?.binding).toEqual({ fieldId: 'f_ram' });
    expect(proposal?.delta.addedBlockers).toMatchObject([
      { kind: 'unavailableOption', fieldId: 'f_ram', code: 'r128' },
    ]);
    // Staged, not committed: the control still shows the value the record holds.
    expect(storedChoice(container, 'f_ram')).toBe('r64');
    expect(entryNamed('f_ram', '64 GB').getAttribute('aria-selected')).toBe('true');
  });

  it('paints a read-only field as the value it holds, with no affordance that could write', () => {
    const { container } = mountChoice({
      initialValues: { f_cpu: 'r24', f_ram: 'r128' },
      translate,
      access: accessOf({ f_ram: 'read_only' }),
    });

    expect(wrapperOf('f_ram').querySelector('[role="listbox"]')).toBeNull();
    expect(wrapperOf('f_ram').querySelectorAll('select, input, button')).toHaveLength(0);
    const output = wrapperOf('f_ram').querySelector('output');
    expect(output?.textContent).toContain('r128');
    expect(
      wrapperOf('f_ram').querySelector(`label[for="${output?.id ?? 'missing'}"]`)?.textContent ??
        '',
    ).toContain('Memory');
    expect(storedChoice(container, 'f_ram')).toBe('r128');
  });

  it.each(['radio', 'multiselect'] as const)(
    'keeps the field label when an unavailable %s falls back to read-only output',
    (control) => {
      const fixture: ControlFixture =
        control === 'radio'
          ? {
              primitive: 'string',
              field: {
                options: [
                  {
                    code: 'a',
                    labelKey: 'l.a',
                    availableWhen: { kind: 'literal', domain: 'boolean', value: false },
                  },
                ],
              },
            }
          : {
              primitive: 'array',
              field: {
                items: { primitive: 'string' },
                options: [
                  {
                    code: 'a',
                    labelKey: 'l.a',
                    availableWhen: { kind: 'literal', domain: 'boolean', value: false },
                  },
                ],
              },
            };
      const { container } = mountControl(control, fixture, {
        schema: schemaFor(control, fixture, { required: false }),
        initialValues: { f_value: control === 'radio' ? 'a' : ['a'] },
        access: [{ fieldId: 'f_value', access: 'read_only' }],
        translate: (key) => LABELS[key] ?? key,
      });
      const output = container.querySelector('[data-binding="f_value"] output');
      expect(output).not.toBeNull();
      expect(
        container.querySelector(`label[for="${output?.id ?? 'missing'}"]`)?.textContent ?? '',
      ).toContain('Choice');
    },
  );

  it('keeps a disabled field’s list readable while no press reaches the session', async () => {
    const user = userEvent.setup();
    const { container } = mountChoice({
      initialValues: { f_cpu: 'r24', f_ram: 'r64' },
      translate,
      rules: [
        {
          ruleId: 'r_ram_off',
          kind: 'enabled',
          scope: 'field',
          fieldId: 'f_ram',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: false },
        },
      ],
    });

    // A failed `enabled` rule does not hide the domain: the reader still sees what is offered,
    // and the group states that it cannot be used.
    const list = listOf('f_ram');
    expect(list.closest('fieldset')?.getAttribute('aria-disabled')).toBe('true');

    await user.click(entryNamed('f_ram', '128 GB'));
    expect(storedChoice(container, 'f_ram')).toBe('r64');
    expect(entryNamed('f_ram', '64 GB').getAttribute('aria-selected')).toBe('true');

    entryNamed('f_ram', '128 GB').focus();
    await user.keyboard('{Enter} ');
    expect(storedChoice(container, 'f_ram')).toBe('r64');
  });
});

describe('a host page that marks an item unavailable', () => {
  it('paints the refused items in place, with the page’s reason and the host’s own words', async () => {
    const user = userEvent.setup();
    const { container } = mountChoice({ translate, optionSources: slotSources() });

    const wrapper = wrapperOf('f_slot');
    await listPainted('f_slot');
    expect(wrapper.querySelector('select')).toBeNull();
    expect(namesOf('f_slot')).toEqual([
      'Choose an option…',
      'Morning',
      'Midday Midday is fully booked',
      'Evening Evening is not available for this answer. Pick another option.',
    ]);

    const midday = entryNamed('f_slot', 'Midday');
    expect(midday.getAttribute('aria-disabled')).toBe('true');
    expect(reasonOf(midday)).toBe('Midday is fully booked');
    // A page item with no reason of its own is described by the host's sentence, and states no
    // identifier that would dangle.
    const evening = entryNamed('f_slot', 'Evening');
    expect(evening.getAttribute('aria-disabled')).toBe('true');
    expect(reasonOf(evening)).toBe(
      'Evening is not available for this answer. Pick another option.',
    );

    // The refused item stays focusable and pressable: the press is the session's to judge.
    evening.focus();
    expect(document.activeElement).toBe(evening);
    await user.click(evening);
    expect(storedChoice(container, 'f_slot')).toBe('slot-c');
    expect(entryNamed('f_slot', 'Evening').getAttribute('aria-selected')).toBe('true');
  });

  it('hands focus to the replacement list when a dependency refresh removes the focused option', async () => {
    const fixture: ControlFixture = {
      primitive: 'string',
      field: {
        optionSource: { kind: 'host', sourceId: 's_choice', dependsOn: ['f_driver'] },
      },
    };
    const base = schemaFor('select', fixture, { required: false });
    const schema: CompiledSchema = {
      ...base,
      fields: [
        { fieldId: 'f_driver', primitive: 'string', control: 'text', labelKey: 'l.driver' },
        ...base.fields,
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_driver', colSpan: 1 },
            { kind: 'field', fieldId: 'f_value', colSpan: 1 },
          ],
        },
      ],
    };
    mountControl('select', fixture, {
      schema,
      initialValues: { f_driver: 'first', f_value: 'a' },
      access: [
        { fieldId: 'f_driver', access: 'read_write' },
        { fieldId: 'f_value', access: 'read_write' },
      ],
      translate: (key) => LABELS[key] ?? key,
      optionSources: {
        s_choice: async (request) => ({
          items:
            request.dependsOn['f_driver'] === 'first'
              ? [
                  { value: 'a', labelKey: 'l.a', available: false },
                  { value: 'b', labelKey: 'l.b' },
                ]
              : [{ value: 'b', labelKey: 'l.b', available: false }],
          nextCursor: null,
        }),
      },
    });
    await settleOptions();
    const alpha = entryNamed('f_value', 'Alpha');
    alpha.focus();
    fireEvent.focus(alpha);
    expect(document.activeElement).toBe(alpha);
    const driver = wrapperOf('f_driver').querySelector('input');
    if (driver === null) throw new Error('the dependency did not paint');

    // Change the dependency without moving focus away from the option being tested.
    fireEvent.change(driver, { target: { value: 'second' } });
    await settleOptions();
    expect(alpha.isConnected).toBe(false);

    await waitFor(() => {
      expect(listOf('f_value')).toBe(document.activeElement);
    });
  });

  it('leaves focus on the page body once the reader put it there', async () => {
    const fixture: ControlFixture = {
      primitive: 'string',
      field: {
        optionSource: { kind: 'host', sourceId: 's_choice', dependsOn: ['f_driver'] },
      },
    };
    const base = schemaFor('select', fixture, { required: false });
    const schema: CompiledSchema = {
      ...base,
      fields: [
        { fieldId: 'f_driver', primitive: 'string', control: 'text', labelKey: 'l.driver' },
        ...base.fields,
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_driver', colSpan: 1 },
            { kind: 'field', fieldId: 'f_value', colSpan: 1 },
          ],
        },
      ],
    };
    mountControl('select', fixture, {
      schema,
      initialValues: { f_driver: 'first', f_value: 'a' },
      access: [
        { fieldId: 'f_driver', access: 'read_write' },
        { fieldId: 'f_value', access: 'read_write' },
      ],
      translate: (key) => LABELS[key] ?? key,
      optionSources: {
        s_choice: async (request) => ({
          items:
            request.dependsOn['f_driver'] === 'first'
              ? [
                  { value: 'a', labelKey: 'l.a', available: false },
                  { value: 'b', labelKey: 'l.b' },
                ]
              : [
                  { value: 'a', labelKey: 'l.a' },
                  { value: 'b', labelKey: 'l.b' },
                ],
          nextCursor: null,
        }),
      },
    });
    await settleOptions();
    const alpha = entryNamed('f_value', 'Alpha');
    alpha.focus();
    fireEvent.focus(alpha);
    expect(document.activeElement).toBe(alpha);
    const driver = wrapperOf('f_driver').querySelector('input');
    if (driver === null) throw new Error('the dependency did not paint');

    // The refresh makes every code available, so the list gives way to the declared select and
    // the keyboard lands on the replacement. That hand-off is the last the request owes: the
    // list that armed it is gone, so nothing can arm it again.
    fireEvent.change(driver, { target: { value: 'second' } });
    await settleOptions();
    const select = wrapperOf('f_value').querySelector('select');
    await waitFor(() => {
      expect(document.activeElement).toBe(select);
    });

    // The reader leaves the field for the page itself. A further refresh re-renders the owner
    // that made the hand-off, and must not take the keyboard back from them.
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.change(driver, { target: { value: 'third' } });
    await settleOptions();

    expect(document.activeElement).toBe(document.body);
    expect(select?.isConnected).toBe(true);
  });

  it('hands focus immediately to a host-sourced combobox input while the refreshed page is pending', async () => {
    const fixture: ControlFixture = {
      primitive: 'string',
      field: {
        optionSource: { kind: 'host', sourceId: 's_choice', dependsOn: ['f_driver'] },
      },
    };
    const base = schemaFor('combobox', fixture, { required: false });
    const schema: CompiledSchema = {
      ...base,
      fields: [
        { fieldId: 'f_driver', primitive: 'string', control: 'text', labelKey: 'l.driver' },
        ...base.fields,
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_driver', colSpan: 1 },
            { kind: 'field', fieldId: 'f_value', colSpan: 1 },
          ],
        },
      ],
    };
    const pending: Array<
      (page: {
        readonly items: readonly {
          readonly value: string;
          readonly labelKey: string;
          readonly available?: boolean;
        }[];
        readonly nextCursor: string | null;
      }) => void
    > = [];
    mountControl('combobox', fixture, {
      schema,
      initialValues: { f_driver: 'first', f_value: 'a' },
      access: [
        { fieldId: 'f_driver', access: 'read_write' },
        { fieldId: 'f_value', access: 'read_write' },
      ],
      translate: (key) => LABELS[key] ?? key,
      optionSources: {
        s_choice: (request) => {
          if (request.dependsOn['f_driver'] === 'first') {
            return Promise.resolve({
              items: [
                { value: 'a', labelKey: 'l.a', available: false },
                { value: 'b', labelKey: 'l.b' },
              ],
              nextCursor: null,
            });
          }
          return new Promise((resolve) => {
            pending.push(resolve);
          });
        },
      },
    });
    await settleOptions();
    const alpha = entryNamed('f_value', 'Alpha');
    alpha.focus();
    fireEvent.focus(alpha);
    expect(document.activeElement).toBe(alpha);

    const driver = wrapperOf('f_driver').querySelector('input');
    if (driver === null) throw new Error('the dependency did not paint');

    // Moving the dependency replaces the choice list with the enabled combobox input while the
    // second page is still in flight; keyboard focus must land on that input immediately rather
    // than dropping to document.body until the request settles.
    fireEvent.change(driver, { target: { value: 'second' } });
    await settleOptions();
    const combobox = wrapperOf('f_value').querySelector('input[role="combobox"]');
    expect(combobox).toBeInstanceOf(HTMLInputElement);
    if (!(combobox instanceof HTMLInputElement)) return;
    expect(combobox.disabled).toBe(false);
    expect(pending).toHaveLength(1);
    expect(document.activeElement).toBe(combobox);

    // Resolving the pending request with all-available options keeps focus on the combobox input.
    const first = pending[0];
    if (first === undefined) throw new Error('expected first refresh request');
    first({
      items: [
        { value: 'a', labelKey: 'l.a' },
        { value: 'b', labelKey: 'l.b' },
      ],
      nextCursor: null,
    });
    await settleOptions();
    expect(document.activeElement).toBe(combobox);

    // Moving to a third basis whose response returns an unavailable option replaces the combobox
    // input with the choice list and hands focus onto that replacement list.
    fireEvent.change(driver, { target: { value: 'third' } });
    await settleOptions();
    expect(pending).toHaveLength(2);
    expect(document.activeElement).toBe(combobox);
    const second = pending[1];
    if (second === undefined) throw new Error('expected second refresh request');
    second({
      items: [{ value: 'b', labelKey: 'l.b', available: false }],
      nextCursor: null,
    });
    await settleOptions();
    await waitFor(() => {
      expect(document.activeElement).toBe(listOf('f_value'));
    });

    // Once the reader explicitly blurs to the page body, a later refresh must not steal focus back.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.change(driver, { target: { value: 'fourth' } });
    await settleOptions();
    expect(pending).toHaveLength(3);
    const third = pending[2];
    if (third === undefined) throw new Error('expected third refresh request');
    third({
      items: [{ value: 'a', labelKey: 'l.a' }],
      nextCursor: null,
    });
    await settleOptions();
    expect(wrapperOf('f_value').querySelector('input[role="combobox"]')).toBeInstanceOf(
      HTMLInputElement,
    );
    expect(document.activeElement).toBe(document.body);
  });

  it('toggles a host-backed multiple selection with its refused item in place', async () => {
    const user = userEvent.setup();
    const fixture: ControlFixture = {
      primitive: 'array',
      field: {
        items: { primitive: 'string' },
        optionSource: { kind: 'host', sourceId: 's_choice' },
      },
    };
    const { container } = mountControl('multiselect', fixture, {
      schema: schemaFor('multiselect', fixture, { required: false }),
      initialValues: { f_value: ['a'] },
      translate: (key) => LABELS[key] ?? key,
      optionSources: {
        s_choice: async () => ({
          items: [
            { value: 'a', labelKey: 'l.a' },
            { value: 'b', labelKey: 'l.b', available: false },
          ],
          nextCursor: null,
        }),
      },
    });
    await settleOptions();

    const list = within(container).getByRole('listbox');
    expect(list.getAttribute('aria-multiselectable')).toBe('true');
    const offered = optionNamed(list, 'Alpha');
    const refused = optionNamed(list, 'Beta');
    expect(offered.getAttribute('aria-selected')).toBe('true');
    expect(refused.getAttribute('aria-disabled')).toBe('true');

    await user.click(refused);
    expect(storedValue(container)).toEqual(['a', 'b']);
    await user.click(offered);
    expect(storedValue(container)).toEqual(['b']);
  });

  it.each(['radio', 'combobox'] as const)(
    'loads a host-backed %s and paints its refused item as a pressable option',
    async (control) => {
      const user = userEvent.setup();
      let loads = 0;
      const fixture: ControlFixture = {
        primitive: 'string',
        field: { optionSource: { kind: 'host', sourceId: 's_choice' } },
      };
      const { container } = mountControl(control, fixture, {
        schema: schemaFor(control, fixture, { required: false }),
        initialValues: { f_value: null },
        translate: (key) => LABELS[key] ?? key,
        optionSources: {
          s_choice: async () => {
            loads += 1;
            return {
              items: [{ value: 'a', labelKey: 'l.a', available: false }],
              nextCursor: null,
            };
          },
        },
      });
      await settleOptions();

      expect(loads).toBe(1);
      expect(within(container).getAllByRole('option')).toHaveLength(control === 'radio' ? 1 : 2);
      const refused = optionNamed(container, 'Alpha');
      expect(refused.getAttribute('aria-disabled')).toBe('true');
      expect(refused.hasAttribute('disabled')).toBe(false);
      await user.click(refused);
      expect(storedValue(container)).toBe('a');
    },
  );

  it.each(['select', 'multiselect'] as const)(
    'does not call an unresolved server-rendered %s page an empty domain',
    (control) => {
      const fixture: ControlFixture =
        control === 'select'
          ? {
              primitive: 'string',
              field: { optionSource: { kind: 'host', sourceId: 's_choice' } },
            }
          : {
              primitive: 'array',
              field: {
                items: { primitive: 'string' },
                optionSource: { kind: 'host', sourceId: 's_choice' },
              },
            };
      const schema = schemaFor(control, fixture, { required: false });
      const html = renderToString(
        <FormProvider
          compiled={schema}
          initialValues={{ f_value: control === 'select' ? null : [] }}
          access={[{ fieldId: 'f_value', access: 'read_write' }]}
          optionSources={{ s_choice: async () => ({ items: [], nextCursor: null }) }}
          idPrefix="unresolved"
        >
          <RenderedForm fields={schema.fields} translate={(key) => LABELS[key] ?? key} />
        </FormProvider>,
      );

      expect(html).not.toContain('data-empty-options');
      expect(html).not.toContain('Loading options…');
    },
  );

  it.each(['select', 'multiselect'] as const)(
    'states neither loading nor an empty domain while a %s dependency is withheld',
    async (control) => {
      let loads = 0;
      const fixture: ControlFixture =
        control === 'select'
          ? {
              primitive: 'string',
              field: {
                optionSource: { kind: 'host', sourceId: 's_choice', dependsOn: ['f_kind'] },
              },
            }
          : {
              primitive: 'array',
              field: {
                items: { primitive: 'string' },
                optionSource: { kind: 'host', sourceId: 's_choice', dependsOn: ['f_kind'] },
              },
            };
      const base = schemaFor(control, fixture, { required: false });
      const schema: CompiledSchema = {
        ...base,
        fields: [
          ...base.fields,
          { fieldId: 'f_kind', primitive: 'string', control: 'text', labelKey: 'l.value' },
        ],
      };
      const { container } = mountControl(control, fixture, {
        schema,
        initialValues: { f_value: control === 'select' ? null : [], f_kind: 'private' },
        access: [
          { fieldId: 'f_value', access: 'read_write' },
          { fieldId: 'f_kind', access: 'masked' },
        ],
        optionSources: {
          s_choice: async () => {
            loads += 1;
            return { items: [], nextCursor: null };
          },
        },
      });
      await settleOptions();

      expect(loads).toBe(0);
      expect(container.querySelector('[data-empty-options]')).toBeNull();
      expect(container.querySelector('[data-options-status]')?.textContent).toBe('');
    },
  );

  it('states a loaded-empty host multiselect', async () => {
    const fixture: ControlFixture = {
      primitive: 'array',
      field: {
        items: { primitive: 'string' },
        optionSource: { kind: 'host', sourceId: 's_choice' },
      },
    };
    const { container } = mountControl('multiselect', fixture, {
      schema: schemaFor('multiselect', fixture, { required: false }),
      initialValues: { f_value: [] },
      optionSources: { s_choice: async () => ({ items: [], nextCursor: null }) },
    });
    await settleOptions();

    expect(container.querySelectorAll('[data-empty-options]')).toHaveLength(1);
    expect(container.querySelector('[data-empty-options]')?.textContent).toBe(
      'This field has no options.',
    );
  });

  it('states a rejected page without calling it loading or empty', async () => {
    mountChoice({
      translate,
      optionSources: {
        s_slot: async () => {
          throw new Error('source offline');
        },
      },
    });
    const wrapper = wrapperOf('f_slot');
    await waitFor(() => {
      expect(wrapper.querySelector('[data-options="failed"]')?.textContent).toContain(
        'source offline',
      );
    });
    expect(wrapper.querySelector('[data-options-status]')?.textContent).toBe('');
    expect(wrapper.querySelector('[data-empty-options]')).toBeNull();
  });

  it('states a page that has not resolved apart from a page that offers nothing', async () => {
    let resolvePage: ((page: OptionPage) => void) | undefined;
    mountChoice({
      translate,
      optionSources: {
        s_slot: () =>
          new Promise<OptionPage>((resolve) => {
            resolvePage = resolve;
          }),
      },
    });
    const wrapper = wrapperOf('f_slot');

    expect(wrapper.querySelector('[data-options-status]')?.textContent).toBe('Loading options…');
    expect(wrapper.querySelector('[data-empty-options]')).toBeNull();

    // The loader runs one microtask after the effect that asked for it.
    await waitFor(() => expect(resolvePage).toBeDefined());
    await act(async () => {
      resolvePage?.({ items: [], nextCursor: null });
    });
    await waitFor(() =>
      expect(wrapper.querySelector('[data-options-status]')?.textContent).toBe(''),
    );
    expect(wrapper.querySelector('[data-empty-options]')?.textContent).toBe(
      'This field has no options.',
    );
    // An empty domain offers no refused entry, so the field keeps its declaration's select.
    expect(wrapper.querySelector('[role="listbox"]')).toBeNull();
  });
});

describe('a host domain that holds further pages', () => {
  /** The action that asks for the next page, named the way the catalogue names it. */
  const moreName = formCopy('en').loadMoreOptions();

  /** A host source whose first page offers one item and states a second page. */
  function pagedSource(
    requests: (string | null)[],
    second: OptionPage | (() => Promise<OptionPage>),
  ): Readonly<Record<string, OptionLoader>> {
    return {
      s_choice: async (request) => {
        requests.push(request.cursor);
        if (request.cursor === null) {
          return { items: [{ value: 'a', labelKey: 'l.a' }], nextCursor: 'page-2' };
        }
        return typeof second === 'function' ? second() : second;
      },
    };
  }

  it.each(['select', 'multiselect'] as const)(
    'paints a refused %s item the reader asked a further page for, and stages it',
    async (control) => {
      const user = userEvent.setup();
      const fixture: ControlFixture =
        control === 'select'
          ? {
              primitive: 'string',
              field: { optionSource: { kind: 'host', sourceId: 's_choice' } },
            }
          : {
              primitive: 'array',
              field: {
                items: { primitive: 'string' },
                optionSource: { kind: 'host', sourceId: 's_choice' },
              },
            };
      const requests: (string | null)[] = [];
      const { container } = mountControl(control, fixture, {
        schema: schemaFor(control, fixture, { required: false }),
        initialValues: { f_value: control === 'select' ? null : [] },
        translate: (key) => LABELS[key] ?? key,
        optionSources: pagedSource(requests, {
          items: [{ value: 'b', labelKey: 'l.b', available: false }],
          nextCursor: null,
        }),
      });
      await settleOptions();

      // Page one refuses nothing, so the field paints the affordance its declaration names and
      // the entry the second page holds is not on screen yet.
      expect(requests).toEqual([null]);
      expect(container.querySelector('[role="listbox"]')).toBeNull();
      expect(container.querySelector('[data-options-more]')).not.toBeNull();

      await user.click(within(container).getByRole('button', { name: moreName }));
      await waitFor(() => {
        expect(container.querySelector('[role="listbox"]')).not.toBeNull();
      });

      // The press requested the cursor the first page stated, and the refused item the second
      // page carried is now the list's to paint and the session's to judge.
      expect(requests).toEqual([null, 'page-2']);
      expect(container.querySelector('[data-options-more]')).toBeNull();
      const refused = optionNamed(container, 'Beta');
      expect(refused.getAttribute('aria-disabled')).toBe('true');
      expect(refused.hasAttribute('disabled')).toBe(false);
      // The reason is part of the name, not a description: WCAG 2.5.3 requires the name to
      // contain the entry's own visible text, so a voice user can address it by that text.
      expect(refused.getAttribute('aria-labelledby')).toBe(
        `${refused.id}-label ${refused.id}-reason`,
      );

      await user.click(refused);
      expect(storedValue(container)).toEqual(control === 'select' ? 'b' : ['b']);
      expect(optionNamed(container, 'Beta').getAttribute('aria-selected')).toBe('true');
    },
  );

  it('hands the keyboard to the control when the press finishes the domain', async () => {
    const user = userEvent.setup();
    const fixture: ControlFixture = {
      primitive: 'string',
      field: { optionSource: { kind: 'host', sourceId: 's_choice' } },
    };
    const requests: (string | null)[] = [];
    const { container } = mountControl('select', fixture, {
      schema: schemaFor('select', fixture, { required: false }),
      initialValues: { f_value: null },
      translate: (key) => LABELS[key] ?? key,
      optionSources: pagedSource(requests, {
        items: [{ value: 'b', labelKey: 'l.b', available: false }],
        nextCursor: null,
      }),
    });
    await settleOptions();

    // The action is a button: Enter presses it exactly as a pointer does.
    const more = within(container).getByRole('button', { name: moreName });
    more.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(container.querySelector('[role="listbox"]')).not.toBeNull();
    });

    // The press removed the button it was made on; the keyboard lands on the list that replaced
    // it rather than on the document.
    const list = container.querySelector('[role="listbox"]');
    expect(document.activeElement).toBe(list);
  });

  it('keeps a held value outside the loaded pages when a visible entry is toggled', async () => {
    const user = userEvent.setup();
    const fixture: ControlFixture = {
      primitive: 'array',
      field: {
        items: { primitive: 'string' },
        optionSource: { kind: 'host', sourceId: 's_choice' },
      },
    };
    const requests: (string | null)[] = [];
    const { container } = mountControl('multiselect', fixture, {
      schema: schemaFor('multiselect', fixture, { required: false }),
      initialValues: { f_value: ['held-elsewhere', 'a'] },
      translate: (key) => LABELS[key] ?? key,
      optionSources: pagedSource(requests, {
        items: [{ value: 'b', labelKey: 'l.b', available: false }],
        nextCursor: null,
      }),
    });
    await settleOptions();
    await user.click(within(container).getByRole('button', { name: moreName }));
    await waitFor(() => {
      expect(container.querySelector('[role="listbox"]')).not.toBeNull();
    });

    await user.click(optionNamed(container, 'Alpha'));

    expect(storedValue(container)).toEqual(['held-elsewhere']);
  });

  it('hands the keyboard to a multiselect when a further page introduces availability', async () => {
    const user = userEvent.setup();
    const fixture: ControlFixture = {
      primitive: 'array',
      field: {
        items: { primitive: 'string' },
        optionSource: { kind: 'host', sourceId: 's_choice' },
      },
    };
    const requests: (string | null)[] = [];
    const { container } = mountControl('multiselect', fixture, {
      schema: schemaFor('multiselect', fixture, { required: false }),
      initialValues: { f_value: [] },
      translate: (key) => LABELS[key] ?? key,
      optionSources: pagedSource(requests, {
        items: [{ value: 'b', labelKey: 'l.b', available: false }],
        nextCursor: null,
      }),
    });
    await settleOptions();

    const more = within(container).getByRole('button', { name: moreName });
    more.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(container.querySelector('[role="listbox"]')).not.toBeNull();
    });

    await waitFor(() => {
      expect(document.activeElement).toBe(container.querySelector('[role="listbox"]'));
    });
  });

  it('asks for one page at a time while a page is in flight', async () => {
    const user = userEvent.setup();
    const fixture: ControlFixture = {
      primitive: 'string',
      field: { optionSource: { kind: 'host', sourceId: 's_choice' } },
    };
    let resolveSecond: ((page: OptionPage) => void) | undefined;
    const requests: (string | null)[] = [];
    const { container } = mountControl('select', fixture, {
      schema: schemaFor('select', fixture, { required: false }),
      initialValues: { f_value: null },
      translate: (key) => LABELS[key] ?? key,
      optionSources: pagedSource(
        requests,
        () =>
          new Promise<OptionPage>((resolve) => {
            resolveSecond = resolve;
          }),
      ),
    });
    await settleOptions();

    const more = within(container).getByRole('button', { name: moreName });
    await user.click(more);
    await waitFor(() => expect(resolveSecond).toBeDefined());

    // The second press lands while the page is loading: the machine states one request per
    // basis, so it is the loading answer rather than a third request.
    expect(more.getAttribute('aria-busy')).toBe('true');
    await user.click(more);
    expect(requests).toEqual([null, 'page-2']);

    await act(async () => {
      resolveSecond?.({ items: [{ value: 'b', labelKey: 'l.b' }], nextCursor: null });
    });
    await waitFor(() => {
      expect(container.querySelector('[data-options-more]')).toBeNull();
    });
    // The domain is complete and still paints the select, so the keyboard that was on the action
    // the press removed lands there.
    await waitFor(() => {
      expect(document.activeElement).toBe(within(container).getByRole('combobox'));
    });
  });

  it('leaves the keyboard where the reader moved it while the page was loading', async () => {
    const user = userEvent.setup();
    let resolveSecond: ((page: OptionPage) => void) | undefined;
    const requests: (string | null)[] = [];
    mountChoice({
      translate,
      optionSources: {
        s_slot: async (request) => {
          requests.push(request.cursor);
          if (request.cursor === null) {
            return { items: [{ value: 'slot-a', labelKey: 'l.slot_a' }], nextCursor: 'page-2' };
          }
          return new Promise<OptionPage>((resolve) => {
            resolveSecond = resolve;
          });
        },
      },
    });
    await settleOptions();

    await user.click(within(wrapperOf('f_slot')).getByRole('button', { name: moreName }));
    await waitFor(() => expect(resolveSecond).toBeDefined());
    // The reader moves to another field's control rather than waiting for the page, so the
    // hand-off must not pull them back when the page lands.
    const elsewhere = wrapperOf('f_cpu').querySelector('select') as HTMLSelectElement;
    await user.click(elsewhere);
    await act(async () => {
      resolveSecond?.({ items: [{ value: 'slot-b', labelKey: 'l.slot_b' }], nextCursor: null });
    });
    await waitFor(() => {
      expect(wrapperOf('f_slot').querySelector('[data-options-more]')).toBeNull();
    });
    expect(document.activeElement).toBe(elsewhere);
  });

  it.each(['select', 'multiselect'] as const)(
    'states an empty %s page that holds another page as unfinished rather than as an empty domain',
    async (control) => {
      const user = userEvent.setup();
      const fixture: ControlFixture =
        control === 'select'
          ? {
              primitive: 'string',
              field: { optionSource: { kind: 'host', sourceId: 's_choice' } },
            }
          : {
              primitive: 'array',
              field: {
                items: { primitive: 'string' },
                optionSource: { kind: 'host', sourceId: 's_choice' },
              },
            };
      const requests: (string | null)[] = [];
      const { container } = mountControl(control, fixture, {
        schema: schemaFor(control, fixture, { required: false }),
        initialValues: { f_value: control === 'select' ? null : [] },
        translate: (key) => LABELS[key] ?? key,
        optionSources: {
          s_choice: async (request) => {
            requests.push(request.cursor);
            return request.cursor === null
              ? { items: [], nextCursor: 'page-2' }
              : { items: [{ value: 'b', labelKey: 'l.b', available: false }], nextCursor: null };
          },
        },
      });
      await settleOptions();

      // A page the host filtered to nothing is not a domain offering nothing: the reader is one
      // press away from the code the next page holds, so the empty sentence would be a lie.
      expect(container.querySelector('[data-empty-options]')).toBeNull();
      await user.click(within(container).getByRole('button', { name: moreName }));
      await waitFor(() => {
        expect(container.querySelector('[role="listbox"]')).not.toBeNull();
      });
      expect(requests).toEqual([null, 'page-2']);
      expect(optionNamed(container, 'Beta').getAttribute('aria-disabled')).toBe('true');
    },
  );

  it('paints no further-page action for a domain that arrived whole', async () => {
    mountChoice({ translate });
    await settleOptions();
    expect(wrapperOf('f_slot').querySelector('[data-options-more]')).toBeNull();
  });

  it('keeps an unloaded committed choice offered in the host choice list while further pages remain', async () => {
    const user = userEvent.setup();
    const fixture: ControlFixture = {
      primitive: 'string',
      field: { optionSource: { kind: 'host', sourceId: 's_choice' } },
    };
    const { container } = mountControl('select', fixture, {
      schema: schemaFor('select', fixture, { required: false }),
      initialValues: { f_value: 'b' },
      translate: (key) => LABELS[key] ?? key,
      optionSources: {
        s_choice: async (request) =>
          request.cursor === null
            ? {
                items: [{ value: 'a', labelKey: 'l.a', available: false }],
                nextCursor: 'page-2',
              }
            : {
                items: [{ value: 'b', labelKey: 'l.b' }],
                nextCursor: null,
              },
      },
    });
    await settleOptions();

    // Page 1 has an unavailable option so `AsyncChoice` paints the host choice list, while
    // `nextCursor` is non-null: the committed value `'b'` stays offered and selected.
    const list = within(container).getByRole('listbox');
    const heldBeforePage2 = optionNamed(list, 'b');
    expect(heldBeforePage2.getAttribute('aria-selected')).toBe('true');
    expect(optionNamed(list, 'Alpha').getAttribute('aria-disabled')).toBe('true');

    // Loading page 2 folds `'b'` into its loaded option label without duplicating it.
    await user.click(within(container).getByRole('button', { name: moreName }));
    await waitFor(() => {
      expect(container.querySelector('[data-options-more]')).toBeNull();
    });
    const heldAfterPage2 = optionNamed(list, 'Beta');
    expect(heldAfterPage2.getAttribute('aria-selected')).toBe('true');
    // Clear option + Alpha + Beta (no leftover fallback entry for `'b'`).
    expect(within(list).getAllByRole('option')).toHaveLength(3);
  });
});

describe('the rest of the availability story the list paints', () => {
  it('toggles a multiple selection in declaration order, refused entries included', async () => {
    const user = userEvent.setup();
    const { container } = mountChoice({ initialValues: { f_box: ['a'] }, translate });

    expect(listOf('f_box').getAttribute('aria-multiselectable')).toBe('true');
    expect(entryNamed('f_box', 'Cargo').getAttribute('aria-disabled')).toBe('true');
    expect(entryNamed('f_box', 'Bag').getAttribute('aria-selected')).toBe('true');

    await user.click(entryNamed('f_box', 'Cargo'));
    expect(storedChoice(container, 'f_box')).toEqual(['a', 'c']);

    await user.click(entryNamed('f_box', 'Seat'));
    expect(storedChoice(container, 'f_box')).toEqual(['a', 'b', 'c']);

    await user.click(entryNamed('f_box', 'Bag'));
    expect(storedChoice(container, 'f_box')).toEqual(['b', 'c']);
  });

  it('paints an undecided code as choosable and says why it is undecided', async () => {
    const user = userEvent.setup();
    const { container } = mountChoice({ initialValues: { f_ram: 'r64' }, translate });
    const carrier = entryNamed('f_carrier', 'Carrier');

    // An unanswered condition is not a refusal: the entry stays operable, and the sentence names
    // the open question rather than pretending the option is offered.
    expect(carrier.getAttribute('aria-disabled')).toBeNull();
    expect(reasonOf(carrier)).toBe(
      'Could not check whether Carrier is available for Shipping. The check could not be answered here.',
    );

    await user.click(carrier);
    expect(storedChoice(container, 'f_carrier')).toBe('carrier');
  });

  it('keeps the field label, description, failure and requirement on the group', () => {
    mountChoice({
      initialValues: { f_cpu: 'r24', f_ram: 'r128' },
      translate,
      rules: errorsFor('f_ram'),
    });
    const wrapper = wrapperOf('f_ram');
    const list = listOf('f_ram');
    const fieldset = list.closest('fieldset');
    if (fieldset === null) throw new Error('the list is not in a group');

    // The caption is the group's legend, and no `<label for>` points at it: a click on the
    // caption must not answer for the whole group.
    expect(fieldset.querySelector('legend')?.textContent).toContain('Memory');
    expect(wrapper.querySelector(`label[for="${list.id}"]`)).toBeNull();
    expect(list.id).not.toBe('');

    // The control is named by the legend and described by the hint and the painted failure, and
    // it states the requirement the declaration carries.
    const describedBy = (list.getAttribute('aria-describedby') ?? '').split(' ');
    expect(describedBy).toHaveLength(2);
    expect(describedBy.map((id) => document.getElementById(id)?.textContent ?? '')).toEqual([
      'Use the standard memory',
      'What ships with the record',
    ]);
    expect(list.getAttribute('aria-required')).toBe('true');
    expect(list.getAttribute('aria-labelledby')).toBe(
      fieldset.querySelector('legend')?.id ?? 'missing',
    );
  });

  it('keeps a held code the domain no longer offers, stated beside the list', () => {
    const { container } = mountChoice({ initialValues: { f_cpu: 'r24', f_ram: 'r8' }, translate });

    expect(entriesOf('f_ram').some((entry) => entry.getAttribute('aria-selected') === 'true')).toBe(
      false,
    );
    expect(wrapperOf('f_ram').querySelector('[data-held-value]')?.textContent).toBe(
      'Memory no longer has that choice. Pick another one.',
    );
    expect(storedChoice(container, 'f_ram')).toBe('r8');
  });
});
