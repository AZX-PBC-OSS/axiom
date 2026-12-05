// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import type {
  CompiledField,
  CompiledMessage,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  LayoutNode,
  OptionPage,
  WireRecord,
} from '@azx-pbc/axiom-runtime';
import { FormProvider, fieldDomId, seededIdFactory, useWizard } from '@azx-pbc/axiom-react';
import { ErrorSummary, FormCopyContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import type { ControlComponentProps, ControlComponents } from '@azx-pbc/axiom-web';

/**
 * The summary's links land on the element the failure is about, that element states it is the one
 * in question, and the deferral note describes the state the control is actually in.
 *
 * A cardinality failure names the repeating record, so its item targets the records container —
 * and that container has to be a focus destination, or the link scrolls and leaves focus behind.
 * A deferred note says "the server did not send this value"; once the reader supplies one, the note
 * is no longer true and must go, together with the `aria-describedby` that named it.
 */

afterEach(cleanup);

const message = (text: string): CompiledMessage => ({
  source: text,
  nodes: [{ kind: 'content', value: text }],
  locale: 'en',
});

const FIELDS = [
  { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' },
  {
    fieldId: 'f_items',
    primitive: 'array',
    rowKey: { mode: 'assigned' as const },
    minItems: 2,
    labelKey: 'l.items',
    fields: [{ fieldId: 'f_row_note', primitive: 'string', control: 'text', labelKey: 'l.row' }],
  },
] as const;

const DOC: CompiledSchema = {
  schemaId: 'shared_summary_relations',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [...FIELDS],
  rules: [],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: FIELDS.map((field) => ({
        kind: 'field' as const,
        fieldId: field.fieldId,
        colSpan: 1,
      })),
    },
  ],
  messages: {
    'l.section': { en: message('Items') },
    'l.note': { en: message('Note') },
    'l.items': { en: message('Items') },
    'l.row': { en: message('Row note') },
  },
};

const ACCESS = [
  { fieldId: 'f_note', access: 'read_write' as const },
  { fieldId: 'f_items', access: 'read_write' as const },
  { fieldId: 'f_row_note', access: 'read_write' as const },
];
const TRANSLATE = (key: string): string =>
  ({
    'l.section': 'Items',
    'l.note': 'Note',
    'l.items': 'Items',
    'l.row': 'Row note',
  })[key] ?? key;

describe('the summary and the record container', () => {
  it('links a cardinality failure at a container that can take focus', () => {
    render(
      <FormProvider
        compiled={DOC}
        initialValues={{}}
        access={ACCESS}
        idPrefix="rel"
        idFactory={seededIdFactory('rel')}
        showErrors="always"
      >
        <ErrorSummary fields={DOC.fields} translate={TRANSLATE} />
        <RenderedForm fields={DOC.fields} translate={TRANSLATE} />
      </FormProvider>,
    );
    const item = document.querySelector('[data-error-summary] li a');
    if (!(item instanceof HTMLAnchorElement)) throw new Error('no summary link');
    expect(item.textContent).toContain('at least 2 entries');
    // The host's sentence names the field once; the item must not prepend the label a second time.
    expect(item.textContent?.match(/Items/g)?.length).toBe(1);
    const href = item.getAttribute('href');
    if (href === null) throw new Error('the item has no target');
    const target = document.getElementById(href.slice(1));
    expect(target?.tagName).toBe('FIELDSET');
    expect(target?.getAttribute('tabindex')).toBe('-1');
    target?.focus();
    expect(document.activeElement).toBe(target);
  });

  it.each(['always', 'touched'] as const)(
    'links a row-scoped unavailable option to the row control with %s reveal',
    (reveal) => {
      const schema: CompiledSchema = {
        schemaId: 'unavailable_option_summary_row',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_rows',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_row_id' },
            labelKey: 'l.rows',
            fields: [
              { fieldId: 'f_row_id', primitive: 'string', control: 'text' },
              {
                fieldId: 'f_choice',
                primitive: 'string',
                control: 'select',
                labelKey: 'l.choice',
                options: [
                  {
                    code: 'm',
                    labelKey: 'l.medium',
                    availableWhen: { kind: 'literal', domain: 'boolean', value: false },
                  },
                ],
              },
            ],
          },
        ],
        layout: [
          {
            kind: 'section',
            titleKey: 'l.rows',
            columns: 1,
            children: [{ kind: 'field', fieldId: 'f_rows', colSpan: 1 }],
          },
        ],
      };
      render(
        <FormProvider
          compiled={schema}
          initialValues={{ f_rows: [{ f_row_id: 'r1', f_choice: 'm' }] }}
          access={[
            { fieldId: 'f_rows', access: 'read_write' },
            { fieldId: 'f_row_id', access: 'read_write' },
            { fieldId: 'f_choice', access: 'read_write' },
          ]}
          idPrefix="rel-option"
          showErrors={reveal}
        >
          <ErrorSummary fields={schema.fields} translate={TRANSLATE} />
          <RenderedForm fields={schema.fields} translate={TRANSLATE} />
        </FormProvider>,
      );
      const item = document.querySelector('[data-error-summary] li a');
      if (!(item instanceof HTMLAnchorElement)) throw new Error('no summary link');
      const href = item.getAttribute('href');
      if (href === null) throw new Error('the item has no target');
      const target = document.getElementById(href.slice(1));
      expect(target).not.toBeNull();
      expect(target?.closest('[data-binding]')?.getAttribute('data-binding')).toBe('f_choice');
      expect(target?.closest('[data-row]')?.getAttribute('data-row')).toBe('r1');
    },
  );

  it('drops the deferred note once a permitted write replaces the withheld value', () => {
    render(
      <FormProvider
        compiled={DOC}
        initialValues={{}}
        access={ACCESS}
        idPrefix="rel-deferred"
        idFactory={seededIdFactory('rel-deferred')}
        showErrors="touched"
        redacted={[{ fieldId: 'f_note' }]}
      >
        <RenderedForm fields={DOC.fields} translate={TRANSLATE} />
      </FormProvider>,
    );
    const note = document.querySelector<HTMLInputElement>('[data-binding="f_note"] input');
    if (note === null) throw new Error('no note control');
    expect(document.querySelector('[data-deferred-note]')).not.toBeNull();
    expect(note.getAttribute('aria-describedby')).toContain('-deferred');

    // The reader's own write replaces the value the server withheld, and the runtime publishes
    // it as the device's value: the note described the old state, so it goes with it.
    fireEvent.change(note, { target: { value: 'answered' } });

    expect(document.querySelector('[data-deferred-note]')).toBeNull();
    expect(note.getAttribute('aria-describedby') ?? '').not.toContain('-deferred');
    expect(note.value).toBe('answered');
  });
});

/** The prefix every id in the marking cases carries, so a summary target is derived, not guessed. */
const PREFIX = 'marks';

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

/** The one requirement these cases state: the shape the engine compiles an authored one into. */
function requiredRule(fieldId: string): CompiledRule {
  return {
    ruleId: `r_${fieldId}`,
    kind: 'required',
    scope: 'field',
    fieldId,
    evaluateOn: 'client',
    expr: TRUE,
    messageKey: 'm.required',
  };
}

/** Every label these cases state, in the one table the artifact and the host both read. */
const MARK_LABELS: Readonly<Record<string, string>> = {
  'l.section': 'Record',
  'l.choice': 'Choice',
  'l.a': 'Alpha',
  'l.b': 'Bravo',
  'l.rank': 'Ranking',
  'l.multi': 'Extras',
  'l.first': 'First',
  'l.second': 'Second',
  'm.required': 'an answer is required',
  'l.recap': 'Recap',
  'l.amount': 'Stored amount',
  'l.re_amount': 'Recap amount',
  'l.price': 'Stored price',
  'l.re_price': 'Recap price',
  'l.when': 'Stored time',
  'l.re_when': 'Recap time',
  'l.place': 'Stored place',
  'l.re_place': 'Recap place',
  'l.note': 'Stored note',
  'l.re_note': 'Recap note',
};

const labelOf = (key: string): string => MARK_LABELS[key] ?? key;

/** One compiled artifact whose messages and labels state the same sentences. */
function schemaOf(input: {
  readonly schemaId: string;
  readonly fields: readonly CompiledField[];
  readonly layout: readonly LayoutNode[];
  readonly rules?: readonly CompiledRule[];
  readonly locales?: readonly string[];
}): CompiledSchema {
  const locales = input.locales ?? ['en'];
  const messages: Record<string, Readonly<Record<string, CompiledMessage>>> = {};
  for (const [key, text] of Object.entries(MARK_LABELS)) {
    messages[key] = Object.fromEntries(locales.map((locale) => [locale, message(text)]));
  }
  return {
    schemaId: input.schemaId,
    schemaVersion: 1,
    exprVersion: 1,
    fields: [...input.fields],
    rules: [...(input.rules ?? [])],
    layout: input.layout,
    messages,
    locales: [...locales],
    defaultLocale: 'en',
  };
}

/** One section that paints every field it is given, in order. */
function sectionOf(fieldIds: readonly string[]): readonly LayoutNode[] {
  return [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: fieldIds.map((fieldId) => ({ kind: 'field' as const, fieldId, colSpan: 1 })),
    },
  ];
}

/** The summary and the form it announces, mounted as the reference host mounts them. */
function mountSummary(
  schema: CompiledSchema,
  options: {
    readonly initialValues?: WireRecord;
    readonly showErrors?: 'always' | 'touched' | 'submit';
    readonly access?: 'read_write' | 'read_only';
    readonly optionSources?: Readonly<Record<string, () => Promise<OptionPage>>>;
    readonly components?: ControlComponents;
    readonly locale?: string;
  } = {},
): HTMLElement {
  const access = options.access ?? 'read_write';
  const copy = formCopy(options.locale);
  const { container } = render(
    <FormProvider
      compiled={schema}
      initialValues={options.initialValues ?? {}}
      access={schema.fields.map((field) => ({ fieldId: field.fieldId, access }))}
      idPrefix={PREFIX}
      idFactory={seededIdFactory(PREFIX)}
      showErrors={options.showErrors ?? 'touched'}
      valueDisplay={copy.display}
      {...(options.optionSources === undefined ? {} : { optionSources: options.optionSources })}
    >
      <FormCopyContext.Provider value={copy}>
        <ErrorSummary fields={schema.fields} translate={labelOf} />
        <RenderedForm
          fields={schema.fields}
          translate={labelOf}
          {...(options.components === undefined ? {} : { components: options.components })}
          {...(options.locale === undefined ? {} : { locale: options.locale })}
        />
      </FormCopyContext.Provider>
    </FormProvider>,
  );
  return container;
}

/** The element the summary's one link names. */
function linkedTarget(): HTMLElement {
  const link = document.querySelector('[data-error-summary] li a');
  if (!(link instanceof HTMLAnchorElement)) throw new Error('no summary link');
  const href = link.getAttribute('href');
  const target = href === null ? null : document.getElementById(href.slice(1));
  if (target === null) throw new Error('the summary target is not painted');
  return target;
}

const CHOICE_OPTIONS: CompiledField['options'] = [
  { code: 'a', labelKey: 'l.a' },
  { code: 'b', labelKey: 'l.b' },
];

const INTEGER_OPTIONS: CompiledField['options'] = [
  { code: 1, labelKey: 'l.a' },
  { code: 2, labelKey: 'l.b' },
];

describe('the summary marks the control it names', () => {
  it.each([
    ['radio', 'string', CHOICE_OPTIONS],
    ['rating', 'integer', INTEGER_OPTIONS],
  ] as const)(
    'marks a %s group as the group it is rather than one of its options',
    (control, primitive, options) => {
      const field: CompiledField = {
        fieldId: 'f_choice',
        primitive,
        control,
        labelKey: 'l.choice',
        options: [...options],
      };
      mountSummary(
        schemaOf({
          schemaId: `marks_${control}_group`,
          fields: [field],
          layout: sectionOf(['f_choice']),
          rules: [requiredRule('f_choice')],
        }),
        { initialValues: { f_choice: null } },
      );

      const group = linkedTarget();
      expect(group.tagName).toBe('FIELDSET');
      expect(group.getAttribute('aria-invalid')).toBe('true');
      expect(group.getAttribute('data-summary-invalid')).toBe('');
      // An option is not the answer in question: marking one of them would tell a reader that
      // exactly that option is wrong while the group it belongs to claims to be valid.
      for (const option of group.querySelectorAll('input[type="radio"]')) {
        expect(option.getAttribute('data-summary-invalid')).toBeNull();
      }
    },
  );

  it('marks the listbox itself, which carries no input to descend to', () => {
    const field: CompiledField = {
      fieldId: 'f_choice',
      primitive: 'string',
      control: 'select',
      labelKey: 'l.choice',
      options: [
        { code: 'a', labelKey: 'l.a' },
        {
          code: 'b',
          labelKey: 'l.b',
          availableWhen: { kind: 'literal', domain: 'boolean', value: false },
        },
      ],
    };
    mountSummary(
      schemaOf({
        schemaId: 'marks_listbox',
        fields: [field],
        layout: sectionOf(['f_choice']),
        rules: [requiredRule('f_choice')],
      }),
      { initialValues: { f_choice: null } },
    );

    const listbox = linkedTarget();
    expect(listbox.getAttribute('role')).toBe('listbox');
    expect(listbox.getAttribute('aria-invalid')).toBe('true');
  });

  it('marks the time segment that carries the summary target id', () => {
    const field: CompiledField = {
      fieldId: 'f_time',
      primitive: 'time',
      control: 'time',
      labelKey: 'l.choice',
    };
    mountSummary(
      schemaOf({
        schemaId: 'marks_time_segment',
        fields: [field],
        layout: sectionOf(['f_time']),
        rules: [requiredRule('f_time')],
      }),
      { initialValues: { f_time: null } },
    );

    const segment = linkedTarget();
    expect(segment.getAttribute('role')).toBe('spinbutton');
    expect(segment.getAttribute('aria-invalid')).toBe('true');
    expect(segment.getAttribute('data-summary-invalid')).toBe('');
  });

  it('marks a button supplied through the host control slot', () => {
    function SignatureButton({ controlId }: ControlComponentProps): ReactElement {
      return (
        <button id={controlId} type="button">
          Sign
        </button>
      );
    }
    const field: CompiledField = {
      fieldId: 'f_signature',
      primitive: 'signature_ref',
      control: 'signature_capture',
      labelKey: 'l.choice',
    };
    mountSummary(
      schemaOf({
        schemaId: 'marks_custom_button',
        fields: [field],
        layout: sectionOf(['f_signature']),
        rules: [requiredRule('f_signature')],
      }),
      {
        initialValues: { f_signature: null },
        components: { signature_capture: SignatureButton },
      },
    );

    const button = linkedTarget();
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('aria-invalid')).toBe('true');
    expect(button.getAttribute('data-summary-invalid')).toBe('');
  });

  it('marks the ranking group, not the picker beside it', () => {
    const field: CompiledField = {
      fieldId: 'f_rank',
      primitive: 'array',
      control: 'rank',
      labelKey: 'l.rank',
      items: { primitive: 'string' },
      rowKey: { mode: 'assigned' },
      minItems: 1,
      options: CHOICE_OPTIONS,
    };
    mountSummary(
      schemaOf({
        schemaId: 'marks_rank',
        fields: [field],
        layout: sectionOf(['f_rank']),
      }),
      { initialValues: { f_rank: [] }, showErrors: 'always' },
    );

    const group = linkedTarget();
    expect(group.tagName).toBe('FIELDSET');
    expect(group.getAttribute('data-summary-invalid')).toBe('');
    // The picker that adds an entry is a separate control inside the group, not the ranking.
    expect(group.querySelector('select')?.getAttribute('data-summary-invalid')).toBeNull();
  });

  it('marks the checkbox group as a group', () => {
    const field: CompiledField = {
      fieldId: 'f_multi',
      primitive: 'array',
      control: 'multiselect',
      labelKey: 'l.multi',
      items: { primitive: 'string' },
      rowKey: { mode: 'assigned' },
      minItems: 1,
      options: CHOICE_OPTIONS,
    };
    mountSummary(
      schemaOf({
        schemaId: 'marks_checkbox_group',
        fields: [field],
        layout: sectionOf(['f_multi']),
      }),
      { initialValues: { f_multi: [] }, showErrors: 'always' },
    );

    const group = linkedTarget();
    expect(group.tagName).toBe('FIELDSET');
    expect(group.getAttribute('data-summary-invalid')).toBe('');
    for (const box of group.querySelectorAll('input[type="checkbox"]')) {
      expect(box.getAttribute('data-summary-invalid')).toBeNull();
    }
  });

  it('leaves the control valid again once the requirement is answered', async () => {
    const field: CompiledField = {
      fieldId: 'f_note',
      primitive: 'string',
      control: 'text',
      labelKey: 'l.note',
    };
    mountSummary(
      schemaOf({
        schemaId: 'marks_clearing',
        fields: [field],
        layout: sectionOf(['f_note']),
        rules: [requiredRule('f_note')],
      }),
      { initialValues: { f_note: null } },
    );
    const input = document.querySelector<HTMLInputElement>('[data-binding="f_note"] input');
    if (input === null) throw new Error('no note control');
    expect(input.getAttribute('data-summary-invalid')).toBe('');

    fireEvent.change(input, { target: { value: 'answered' } });

    await waitFor(() => {
      expect(document.querySelector('[data-error-summary]')).toBeNull();
      expect(input.getAttribute('data-summary-invalid')).toBeNull();
      // The mark recounted the announcement; the binding's own answer is what remains.
      expect(input.getAttribute('aria-invalid')).toBe('false');
    });
  });

  it('keeps a control’s own invalid answer when a host-owned issue clears', async () => {
    const field: CompiledField = {
      fieldId: 'f_amount',
      primitive: 'decimal',
      control: 'decimal',
      labelKey: 'l.amount',
    };
    const schema = schemaOf({
      schemaId: 'marks_host_issue_clearing',
      fields: [field],
      layout: sectionOf(['f_amount']),
    });
    const targetId = fieldDomId(PREFIX, 'f_amount');
    const page = (hostIssue: boolean): ReactElement => (
      <FormProvider
        compiled={schema}
        initialValues={{ f_amount: '1' }}
        access={[{ fieldId: 'f_amount', access: 'read_write' }]}
        idPrefix={PREFIX}
        idFactory={seededIdFactory(PREFIX)}
        showErrors="touched"
      >
        <ErrorSummary
          fields={schema.fields}
          translate={labelOf}
          extraItems={hostIssue ? [{ targetId, message: 'the amount needs host approval' }] : []}
        />
        <RenderedForm fields={schema.fields} translate={labelOf} />
      </FormProvider>
    );
    const { rerender } = render(page(true));
    const input = document.querySelector<HTMLInputElement>('[data-binding="f_amount"] input');
    if (input === null) throw new Error('no amount control');

    fireEvent.change(input, { target: { value: 'not-a-number' } });
    await waitFor(() => {
      expect(document.querySelector('[data-buffer="refused"]')).not.toBeNull();
    });

    rerender(page(false));

    await waitFor(() => {
      expect(document.querySelector('[data-error-summary]')).toBeNull();
      expect(input.getAttribute('data-summary-invalid')).toBeNull();
      expect(input.getAttribute('aria-invalid')).toBe('true');
    });
  });

  it('restores the binding when the summary unmounts', () => {
    const field: CompiledField = {
      fieldId: 'f_note',
      primitive: 'string',
      control: 'text',
      labelKey: 'l.note',
    };
    const schema = schemaOf({
      schemaId: 'marks_summary_unmount',
      fields: [field],
      layout: sectionOf(['f_note']),
    });
    const targetId = fieldDomId(PREFIX, 'f_note');
    const page = (showSummary: boolean): ReactElement => (
      <FormProvider
        compiled={schema}
        initialValues={{ f_note: 'answered' }}
        access={[{ fieldId: 'f_note', access: 'read_write' }]}
        idPrefix={PREFIX}
        idFactory={seededIdFactory(PREFIX)}
        showErrors="touched"
      >
        {showSummary ? (
          <ErrorSummary
            fields={schema.fields}
            translate={labelOf}
            extraItems={[{ targetId, message: 'the note needs host approval' }]}
          />
        ) : null}
        <RenderedForm fields={schema.fields} translate={labelOf} />
      </FormProvider>
    );
    const { rerender } = render(page(true));
    const input = document.querySelector<HTMLInputElement>('[data-binding="f_note"] input');
    if (input === null) throw new Error('no note control');
    expect(input.getAttribute('aria-invalid')).toBe('true');

    rerender(page(false));

    expect(input.getAttribute('aria-invalid')).toBe('false');
    expect(input.getAttribute('data-summary-invalid')).toBeNull();
  });

  it('marks the control a host-owned issue names', () => {
    const field: CompiledField = {
      fieldId: 'f_choice',
      primitive: 'string',
      control: 'radio',
      labelKey: 'l.choice',
      options: CHOICE_OPTIONS,
    };
    const schema = schemaOf({
      schemaId: 'marks_host_issue',
      fields: [field],
      layout: sectionOf(['f_choice']),
    });
    const { container } = render(
      <FormProvider
        compiled={schema}
        initialValues={{ f_choice: 'a' }}
        access={[{ fieldId: 'f_choice', access: 'read_write' }]}
        idPrefix={PREFIX}
        idFactory={seededIdFactory(PREFIX)}
        showErrors="touched"
      >
        <ErrorSummary
          fields={schema.fields}
          translate={labelOf}
          extraItems={[
            { targetId: fieldDomId(PREFIX, 'f_choice'), message: 'the record needs this signed' },
          ]}
        />
        <RenderedForm fields={schema.fields} translate={labelOf} />
      </FormProvider>,
    );

    expect(container.querySelector('[data-error-summary] li')?.textContent).toContain(
      'the record needs this signed',
    );
    const group = linkedTarget();
    expect(group.tagName).toBe('FIELDSET');
    expect(group.getAttribute('aria-invalid')).toBe('true');
  });
});

describe('the summary marks a control its step paints later', () => {
  const STEP_FIELDS: readonly CompiledField[] = [
    { fieldId: 'f_first', primitive: 'string', control: 'text', labelKey: 'l.first' },
    { fieldId: 'f_second', primitive: 'string', control: 'text', labelKey: 'l.second' },
  ];

  const STEP_SCHEMA = schemaOf({
    schemaId: 'marks_step_arrival',
    fields: STEP_FIELDS,
    rules: [requiredRule('f_first'), requiredRule('f_second')],
    layout: [
      {
        kind: 'wizard',
        children: [
          {
            kind: 'step',
            stepId: 'step_first',
            titleKey: 'l.first',
            columns: 1,
            children: [{ kind: 'field', fieldId: 'f_first', colSpan: 1 }],
          },
          {
            kind: 'step',
            stepId: 'step_second',
            titleKey: 'l.second',
            columns: 1,
            children: [{ kind: 'field', fieldId: 'f_second', colSpan: 1 }],
          },
        ],
      },
    ],
  });

  /** A host cursor: the page moves the step, the library paints what the step holds. */
  function Next(): ReactElement {
    const wizard = useWizard('step_first');
    return (
      <button type="button" onClick={() => wizard.setStepId('step_second')}>
        Next
      </button>
    );
  }

  it('marks the newly painted control while the issue list itself is unchanged', async () => {
    const { container } = render(
      <FormProvider
        compiled={STEP_SCHEMA}
        initialValues={{ f_first: 'answered', f_second: null }}
        access={STEP_FIELDS.map((field) => ({ fieldId: field.fieldId, access: 'read_write' }))}
        idPrefix={PREFIX}
        idFactory={seededIdFactory(PREFIX)}
        showErrors="touched"
      >
        <ErrorSummary fields={STEP_SCHEMA.fields} translate={labelOf} />
        <RenderedForm fields={STEP_SCHEMA.fields} translate={labelOf} />
        <Next />
      </FormProvider>,
    );
    // The summary already names the second page's requirement, and that page is not painted.
    expect(container.querySelector('[data-error-summary] li a')?.getAttribute('href')).toBe(
      `#${fieldDomId(PREFIX, 'f_second')}`,
    );
    expect(container.querySelector('[data-binding="f_second"]')).toBeNull();

    const next = container.querySelector('button');
    if (next === null) throw new Error('no next button');
    fireEvent.click(next);

    const painted = container.querySelector<HTMLInputElement>('[data-binding="f_second"] input');
    expect(painted).not.toBeNull();
    // The list identity did not move, so the mark follows the rendered tree rather than a
    // re-computation of the same items.
    await waitFor(() => {
      expect(painted?.getAttribute('aria-invalid')).toBe('true');
    });
    expect(painted?.getAttribute('data-summary-invalid')).toBe('');
  });
});

describe('the summary follows a control the page replaces', () => {
  it('moves the mark from a loading placeholder to the group that replaces it', async () => {
    const field: CompiledField = {
      fieldId: 'f_multi',
      primitive: 'array',
      control: 'multiselect',
      labelKey: 'l.multi',
      items: { primitive: 'string' },
      rowKey: { mode: 'assigned' },
      minItems: 1,
      optionSource: { kind: 'host', sourceId: 's_extras' },
    };
    let settle: (page: OptionPage) => void = () => {};
    // One promise for every request the session makes of this source: a host that is slow to
    // answer answers the page it was asked for, not whichever request arrived last.
    const pending = new Promise<OptionPage>((done) => {
      settle = done;
    });
    const load = (): Promise<OptionPage> => pending;
    const controlId = fieldDomId(PREFIX, 'f_multi');
    const container = mountSummary(
      schemaOf({
        schemaId: 'marks_loading_domain',
        fields: [field],
        layout: sectionOf(['f_multi']),
      }),
      { initialValues: { f_multi: [] }, showErrors: 'always', optionSources: { s_extras: load } },
    );

    // While the domain loads, the affordance that carries the binding id is the disabled select.
    expect(document.getElementById(controlId)?.tagName).toBe('SELECT');
    expect(document.getElementById(controlId)?.getAttribute('data-summary-invalid')).toBe('');

    await act(async () => {
      settle({
        items: [
          { labelKey: 'l.a', value: 'a' },
          { labelKey: 'l.b', value: 'b' },
        ],
        nextCursor: null,
      });
    });

    await waitFor(() => {
      const painted = document.getElementById(controlId);
      expect(painted?.tagName).toBe('FIELDSET');
      expect(painted?.getAttribute('aria-invalid')).toBe('true');
      expect(painted?.getAttribute('data-summary-invalid')).toBe('');
    });
    expect(container.querySelector('select[multiple]')).toBeNull();
  });
});

describe('a summary card states one direction for one value', () => {
  /**
   * The values the card shows, each with the label its recap states: one table, so a field and
   * the readout beside it are the same answer under two names.
   */
  const CARD: readonly { readonly field: CompiledField; readonly recapLabelKey: string }[] = [
    {
      field: {
        fieldId: 'f_amount',
        primitive: 'decimal',
        control: 'decimal',
        labelKey: 'l.amount',
      },
      recapLabelKey: 'l.re_amount',
    },
    {
      field: {
        fieldId: 'f_price',
        primitive: 'money',
        control: 'money',
        labelKey: 'l.price',
        currency: 'AUD',
        scale: 2,
      },
      recapLabelKey: 'l.re_price',
    },
    {
      field: { fieldId: 'f_when', primitive: 'instant', control: 'datetime', labelKey: 'l.when' },
      recapLabelKey: 'l.re_when',
    },
    {
      field: { fieldId: 'f_place', primitive: 'coordinate', control: 'map', labelKey: 'l.place' },
      recapLabelKey: 'l.re_place',
    },
    {
      field: { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' },
      recapLabelKey: 'l.re_note',
    },
  ];

  const CARD_VALUES: WireRecord = {
    f_amount: '1234.5',
    f_price: { minor: '125000', currency: 'AUD', scale: 2 },
    f_when: '2026-03-04T09:30:00.000Z',
    f_place: { latitude: '-33.8688', longitude: '151.2093' },
    f_note: 'Leave at the door.',
  };

  const CARD_SCHEMA = schemaOf({
    schemaId: 'marks_summary_direction',
    locales: ['en', 'ar'],
    fields: CARD.map((entry) => entry.field),
    rules: CARD.map(({ field }) => {
      const value = CARD_VALUES[field.fieldId];
      if (value === undefined) throw new Error(`no card value for ${field.fieldId}`);
      return {
        ruleId: `r_${field.fieldId}`,
        kind: 'compute',
        scope: 'field',
        fieldId: field.fieldId,
        evaluateOn: 'client',
        expr: { kind: 'literal', domain: field.primitive, value },
      };
    }),
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [
          ...CARD.map((entry) => ({
            kind: 'field' as const,
            fieldId: entry.field.fieldId,
            colSpan: 1,
          })),
          {
            kind: 'summary_card',
            titleKey: 'l.recap',
            readouts: CARD.map((entry) => ({
              labelKey: entry.recapLabelKey,
              value: { kind: 'path' as const, path: entry.field.fieldId },
            })),
            fields: CARD.map((entry) => entry.field.fieldId),
          },
        ],
      },
    ],
  });

  /** The `dir` each row of the card states, keyed by the row's own label. */
  function directionsOf(container: HTMLElement): ReadonlyMap<string, string | null> {
    const directions = new Map<string, string | null>();
    for (const row of container.querySelectorAll('[data-summary] dl > div')) {
      const label = row.querySelector('dt')?.textContent ?? '';
      directions.set(label, row.querySelector('dd > bdi')?.getAttribute('dir') ?? null);
    }
    return directions;
  }

  it('isolates the same value alike in the recap and in the field it recaps', () => {
    const container = mountSummary(CARD_SCHEMA, {
      initialValues: CARD_VALUES,
      access: 'read_only',
      locale: 'ar',
    });
    // The premise: the card is painted in a right-to-left sentence.
    expect(container.querySelector('[data-render-tree]')?.getAttribute('dir')).toBe('rtl');

    const directions = directionsOf(container);
    for (const label of [
      ['Recap amount', 'Stored amount'],
      ['Recap price', 'Stored price'],
      ['Recap time', 'Stored time'],
      ['Recap place', 'Stored place'],
    ]) {
      const [recap, stored] = label;
      // A readout arrives without a declaration and a field arrives with one, so the two halves
      // of one card are the case where a per-surface rule drifts apart.
      expect(directions.get(recap ?? ''), `${recap ?? ''} is not a left-to-right run`).toBe('ltr');
      expect(directions.get(stored ?? ''), `${stored ?? ''} is not a left-to-right run`).toBe(
        'ltr',
      );
    }
    for (const fieldId of ['f_amount', 'f_price', 'f_when', 'f_place']) {
      const readOnly = container.querySelector(`[data-readonly="${fieldId}"] bdi`);
      expect(readOnly?.getAttribute('dir'), `${fieldId} read-only output`).toBe('ltr');
    }
    // The reader's own words are not a run: isolating them would hold them out of the sentence.
    expect(directions.get('Recap note')).toBeNull();
    expect(directions.get('Stored note')).toBeNull();
    expect(container.querySelector('[data-readonly="f_note"] bdi')?.getAttribute('dir')).toBeNull();
  });
});
