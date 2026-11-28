// @vitest-environment jsdom
import { FormProvider, seededIdFactory, useField } from '@azx-pbc/axiom-react';
import type {
  CompiledField,
  CompiledMessage,
  CompiledSchema,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { HostActionsContext, RenderedForm } from '@azx-pbc/axiom-web';
import type { HostActions } from '@azx-pbc/axiom-web';

/**
 * The control-clarity fixes, one case each.
 *
 * A placeholder that says what it does, a formatted echo the entry is described by, a native
 * multi-select that keeps its description, a stepper that waits for a dirty draft, a tags
 * entry that states its comma rule and announces its count, and radios that leave the group's
 * invalid and described-by relations on the group. Every assertion reads the record or a DOM
 * relation, never the markup agreeing with itself.
 */

afterEach(cleanup);

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

const LABELS: Readonly<Record<string, string>> = {
  'l.choice': 'Choice',
  'l.agree': 'Agree',
  'l.price': 'Price',
  'l.channels': 'Contact channels',
  'l.help': 'Help text',
  'l.count': 'Count',
  'l.tags': 'Tags',
  'l.pick': 'Pick one',
  'l.a': 'A',
  'l.b': 'B',
};

const FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_choice',
    primitive: 'string',
    control: 'select',
    labelKey: 'l.choice',
    options: [
      { code: 'a', labelKey: 'l.a' },
      { code: 'b', labelKey: 'l.b' },
    ],
  },
  {
    fieldId: 'f_agree',
    primitive: 'boolean',
    control: 'select',
    labelKey: 'l.agree',
  },
  {
    fieldId: 'f_price',
    primitive: 'money',
    control: 'money',
    labelKey: 'l.price',
    currency: 'AUD',
    scale: 2,
  },
  {
    fieldId: 'f_channels',
    primitive: 'array',
    control: 'multiselect',
    labelKey: 'l.channels',
    descriptionKey: 'l.help',
    rowKey: { mode: 'assigned' },
    items: { primitive: 'string' },
    options: [
      { code: 'email', labelKey: 'l.a' },
      { code: 'sms', labelKey: 'l.b' },
    ],
  },
  {
    fieldId: 'f_count',
    primitive: 'integer',
    control: 'integer',
    labelKey: 'l.count',
  },
  {
    fieldId: 'f_tags',
    primitive: 'array',
    control: 'tags',
    labelKey: 'l.tags',
    rowKey: { mode: 'assigned' },
    items: { primitive: 'string' },
  },
  {
    fieldId: 'f_pick',
    primitive: 'string',
    control: 'radio',
    labelKey: 'l.pick',
    descriptionKey: 'l.help',
    options: [
      { code: 'a', labelKey: 'l.a' },
      { code: 'b', labelKey: 'l.b' },
    ],
  },
];

const MESSAGES: Readonly<Record<string, Readonly<Record<string, CompiledMessage>>>> =
  Object.fromEntries(Object.entries(LABELS).map(([key, text]) => [key, { en: message(text) }]));

const DOCUMENT: CompiledSchema = {
  schemaId: 'control_clarity',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [...FIELDS],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.choice',
      columns: 1,
      children: FIELDS.map((field) => ({
        kind: 'field' as const,
        fieldId: field.fieldId,
        colSpan: 1,
      })),
    },
  ],
  messages: MESSAGES,
};

const ACCESS = FIELDS.map((field) => ({ fieldId: field.fieldId, access: 'read_write' as const }));

const INITIAL: Readonly<Record<string, WireValue | null>> = {
  f_choice: 'a',
  f_agree: null,
  f_price: { minor: '120000', currency: 'AUD', scale: 2 },
  f_channels: [],
  f_count: 5,
  f_tags: null,
  f_pick: null,
};

function ValueProbe({ fieldId }: { readonly fieldId: string }): ReactElement {
  const field = useField(fieldId);
  return <output data-testid={`value:${fieldId}`}>{JSON.stringify(field.value ?? null)}</output>;
}

function mount(actions: HostActions = {}): HTMLElement {
  const { container } = render(
    <HostActionsContext.Provider value={actions}>
      <FormProvider
        compiled={DOCUMENT}
        initialValues={{ ...INITIAL }}
        access={ACCESS}
        showErrors="always"
        idPrefix="clarity"
        idFactory={seededIdFactory('clarity')}
      >
        <RenderedForm fields={DOCUMENT.fields} translate={(key) => LABELS[key] ?? key} />
        {FIELDS.map((field) => (
          <ValueProbe key={field.fieldId} fieldId={field.fieldId} />
        ))}
      </FormProvider>
    </HostActionsContext.Provider>,
  );
  return container;
}

function stored(container: HTMLElement, fieldId: string): unknown {
  const probe = container.querySelector(`[data-testid="value:${fieldId}"]`);
  if (probe === null) throw new Error(`no value probe for ${fieldId}`);
  return JSON.parse(probe.textContent ?? 'null');
}

function element<T extends Element>(container: HTMLElement, selector: string): T {
  const found = container.querySelector<T>(selector);
  if (found === null) throw new Error(`no element for ${selector}`);
  return found;
}

describe('a choice placeholder says what it does', () => {
  it('names the no-choice entry of a select and still clears on choose', () => {
    const container = mount();
    const select = element<HTMLSelectElement>(container, '[data-binding="f_choice"] select');
    const placeholder = select.querySelector('option');
    if (placeholder === null) throw new Error('the select has no placeholder entry');
    expect(placeholder.getAttribute('value')).toBe('');
    expect(placeholder.textContent).toBe('Choose an option…');
    fireEvent.change(select, { target: { value: '' } });
    expect(stored(container, 'f_choice')).toBeNull();
  });

  it('names the no-choice entry of a boolean select', () => {
    const container = mount();
    const select = element<HTMLSelectElement>(container, '[data-binding="f_agree"] select');
    const placeholder = select.querySelector('option');
    if (placeholder === null) throw new Error('the boolean select has no placeholder entry');
    expect(placeholder.getAttribute('value')).toBe('');
    expect(placeholder.textContent).toBe('Choose an option…');
  });
});

describe('a formatted echo is part of the entry description', () => {
  it('describes a money entry by its formatted amount as well as its currency', () => {
    const container = mount();
    const input = element<HTMLInputElement>(container, '[data-binding="f_price"] input');
    const describedBy = (input.getAttribute('aria-describedby') ?? '').split(' ');
    expect(describedBy).toContain(`${input.id}-currency`);
    expect(describedBy).toContain(`${input.id}-display`);
    expect(container.querySelector(`[id="${input.id}-display"]`)).not.toBeNull();
  });
});

describe('a native multi-select keeps its description', () => {
  it('passes the shared described-by through instead of erasing it', () => {
    const container = mount({ nativeMultiSelect: true });
    const select = element<HTMLSelectElement>(
      container,
      '[data-binding="f_channels"] select[multiple]',
    );
    const hint = element<HTMLElement>(container, '[data-binding="f_channels"] p.ax-hint');
    expect((select.getAttribute('aria-describedby') ?? '').split(' ')).toContain(hint.id);
  });
});

describe('an integer step waits for a dirty draft', () => {
  it('leaves a half-typed entry alone when the arrow key steps', () => {
    const container = mount();
    const input = element<HTMLInputElement>(container, '[data-binding="f_count"] input');
    expect(input.value).toBe('5');
    fireEvent.change(input, { target: { value: '5.' } });
    expect(input.value).toBe('5.');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    // The draft is work in progress the record does not hold: the step is refused and the
    // text the reader typed stays on screen.
    expect(stored(container, 'f_count')).toBe(5);
    expect(input.value).toBe('5.');
  });

  it('disables the stepper buttons while the draft is dirty and re-enables them when clean', () => {
    const container = mount();
    const input = element<HTMLInputElement>(container, '[data-binding="f_count"] input');
    const buttons = [
      ...container.querySelectorAll<HTMLButtonElement>(
        '[data-binding="f_count"] .ax-stepper__button',
      ),
    ];
    expect(buttons).toHaveLength(2);
    expect(buttons.every((button) => !button.disabled)).toBe(true);
    fireEvent.change(input, { target: { value: '5.' } });
    expect(buttons.every((button) => button.disabled)).toBe(true);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.value).toBe('5');
    expect(buttons.every((button) => !button.disabled)).toBe(true);
  });

  it('still steps a clean entry', () => {
    const container = mount();
    const input = element<HTMLInputElement>(container, '[data-binding="f_count"] input');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(stored(container, 'f_count')).toBe(6);
  });
});

describe('a freeform tags entry states its rule and announces its count', () => {
  it('describes the entry by the comma rule and announces the committed count', () => {
    const container = mount();
    const input = element<HTMLInputElement>(container, '[data-binding="f_tags"] input');
    const hint = element<HTMLElement>(container, '[data-binding="f_tags"] p.ax-hint');
    expect(hint.textContent).toBe('Separate entries with commas.');
    expect((input.getAttribute('aria-describedby') ?? '').split(' ')).toContain(hint.id);
    const status = element<HTMLElement>(container, '[data-binding="f_tags"] [data-tags-count]');
    expect(status.getAttribute('role')).toBe('status');
    fireEvent.change(input, { target: { value: 'alpha, beta' } });
    fireEvent.blur(input);
    expect(stored(container, 'f_tags')).toEqual(['alpha', 'beta']);
    expect(status.textContent).toBe('2 entries.');
  });
});

describe('a radio group keeps failure relations on the group', () => {
  it('leaves aria-invalid and aria-describedby off every radio input', () => {
    const container = mount();
    const group = element<HTMLFieldSetElement>(
      container,
      '[data-binding="f_pick"] fieldset.ax-radio-group',
    );
    const hint = element<HTMLElement>(container, '[data-binding="f_pick"] p.ax-hint');
    expect((group.getAttribute('aria-describedby') ?? '').split(' ')).toContain(hint.id);
    const inputs = [...group.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(inputs.length).toBeGreaterThan(0);
    for (const input of inputs) {
      expect(input.getAttribute('aria-required')).not.toBeNull();
      expect(input.getAttribute('aria-invalid')).toBeNull();
      expect(input.getAttribute('aria-describedby')).toBeNull();
    }
  });
});
