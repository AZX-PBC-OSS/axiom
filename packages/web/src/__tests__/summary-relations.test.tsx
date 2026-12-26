// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { fieldKey } from '@azx-pbc/axiom-runtime';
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
import {
  FormProvider,
  fieldDomId,
  fieldErrorId,
  seededIdFactory,
  useForm,
  useWizard,
} from '@azx-pbc/axiom-react';
import type { FormHandle } from '@azx-pbc/axiom-react';
import { ErrorSummary, FormCopyContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import type { ControlComponentProps, ControlComponents } from '@azx-pbc/axiom-web';
import { message, messagesOf } from './compiled-message.js';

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

  it.each(['always', 'touched', 'submit'] as const)(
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
      expect(document.querySelector('[data-error-summary]')?.getAttribute('role')).toBe('alert');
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

  it.each(['always', 'touched', 'submit'] as const)(
    'states one row-scoped invalid option linked at its control with %s reveal',
    (reveal) => {
      const schema: CompiledSchema = {
        schemaId: 'invalid_option_summary_row',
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
                options: [{ code: 'current', labelKey: 'l.a' }],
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
          initialValues={{ f_rows: [{ f_row_id: 'r1', f_choice: 'stale' }] }}
          access={[
            { fieldId: 'f_rows', access: 'read_write' },
            { fieldId: 'f_row_id', access: 'read_write' },
            { fieldId: 'f_choice', access: 'read_write' },
          ]}
          idPrefix="rel-invalid"
          showErrors={reveal}
        >
          <ErrorSummary fields={schema.fields} translate={TRANSLATE} />
          <RenderedForm fields={schema.fields} translate={TRANSLATE} />
        </FormProvider>,
      );

      expect(document.querySelectorAll('[data-error-summary] li')).toHaveLength(1);
      const item = document.querySelector('[data-error-summary] li a');
      if (!(item instanceof HTMLAnchorElement)) throw new Error('no summary link');
      const target = document.getElementById(item.getAttribute('href')?.slice(1) ?? '');
      expect(target?.closest('[data-row]')?.getAttribute('data-row')).toBe('r1');
      expect(target?.closest('[data-binding]')?.getAttribute('data-binding')).toBe('f_choice');
    },
  );

  it('links a row-scoped media constraint at its own control before submit reveal', () => {
    const schema: CompiledSchema = {
      schemaId: 'media_summary_row',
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
              fieldId: 'f_photo',
              primitive: 'media_ref',
              control: 'media_capture',
              labelKey: 'l.photo',
              maxBytes: 1024,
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
        initialValues={{
          f_rows: [
            {
              f_row_id: 'r1',
              f_photo: {
                id: 'photo_1',
                sha256: 'a'.repeat(64),
                mime: 'image/jpeg',
                byteSize: 2048,
                status: 'READY',
                tags: [],
              },
            },
          ],
        }}
        access={[
          { fieldId: 'f_rows', access: 'read_write' },
          { fieldId: 'f_row_id', access: 'read_write' },
          { fieldId: 'f_photo', access: 'read_write' },
        ]}
        idPrefix="rel-media"
        showErrors="submit"
      >
        <ErrorSummary fields={schema.fields} translate={TRANSLATE} />
        <RenderedForm fields={schema.fields} translate={TRANSLATE} />
      </FormProvider>,
    );

    expect(document.querySelector('[data-error-summary]')?.getAttribute('role')).toBe('alert');
    const item = document.querySelector('[data-error-summary] li a');
    if (!(item instanceof HTMLAnchorElement)) throw new Error('no summary link');
    const target = document.getElementById(item.getAttribute('href')?.slice(1) ?? '');
    expect(target?.closest('[data-row]')?.getAttribute('data-row')).toBe('r1');
    expect(target?.closest('[data-binding]')?.getAttribute('data-binding')).toBe('f_photo');
    target?.focus();
    expect(document.activeElement).toBe(target);
  });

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

describe('the inline failure region', () => {
  it('is mounted politely before its first message and receives that message in place', () => {
    mountSummary(
      schemaOf({
        schemaId: 'inline_live_region',
        fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' }],
        layout: sectionOf(['f_note']),
        rules: [requiredRule('f_note')],
      }),
      { initialValues: { f_note: null } },
    );
    const input = document.querySelector<HTMLInputElement>('[data-binding="f_note"] input');
    if (input === null) throw new Error('the note control was not painted');
    const errorId = fieldErrorId(PREFIX, 'f_note');
    const region = document.getElementById(errorId);
    expect(region).not.toBeNull();
    expect(region?.getAttribute('aria-live')).toBe('polite');
    expect(region?.textContent).toBe('');
    expect(input.getAttribute('aria-describedby') ?? '').not.toContain(errorId);

    fireEvent.blur(input);

    // The element that was already on the page receives the sentence. A region that mounts with
    // its text is silent in some readers, which is why the container is not conditional.
    expect(document.getElementById(errorId)).toBe(region);
    expect(region?.textContent).toBe(labelOf('m.required'));
    expect(input.getAttribute('aria-describedby') ?? '').toContain(errorId);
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

/** A requirement the artifact wrote no words for, so the host's own sentence names the field. */
function silentRequirementRule(fieldId: string): CompiledRule {
  return {
    ruleId: `r_${fieldId}_silent`,
    kind: 'required',
    scope: 'field',
    fieldId,
    evaluateOn: 'client',
    expr: TRUE,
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
  'l.score': 'Score',
  'l.kitchen': 'Kitchen',
  'l.kitchen_note': 'Kitchen note',
  'l.kitchen_items': 'Kitchen items',
  'l.room': 'Room',
  'l.room_code': 'Room code',
  'l.room_name': 'Room name',
  'l.qty': 'Quantity',
  'm.score_low': 'The score must be at least 3.',
  'm.qty_low': 'A quantity must be at least one.',
  'm.gate': 'A reviewer must approve this record.',
  'm.amount_scale': 'Use at most one decimal place.',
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

/** Every declared binding id, a nested record's or array's members included. */
function declaredIdsOf(fields: readonly CompiledField[]): readonly string[] {
  return fields.flatMap((field) =>
    field.fields === undefined ? [field.fieldId] : [field.fieldId, ...declaredIdsOf(field.fields)],
  );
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
    readonly captureHandle?: ((handle: FormHandle) => void) | undefined;
  } = {},
): HTMLElement {
  const access = options.access ?? 'read_write';
  const copy = formCopy(options.locale);
  const { container } = render(
    <FormProvider
      compiled={schema}
      initialValues={options.initialValues ?? {}}
      access={declaredIdsOf(schema.fields).map((fieldId) => ({ fieldId, access }))}
      idPrefix={PREFIX}
      idFactory={seededIdFactory(PREFIX)}
      showErrors={options.showErrors ?? 'touched'}
      valueDisplay={copy.display}
      {...(options.optionSources === undefined ? {} : { optionSources: options.optionSources })}
    >
      <FormCopyContext.Provider value={copy}>
        {options.captureHandle === undefined ? null : (
          <SummaryHandleReader capture={options.captureHandle} />
        )}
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

/** Reads the session behind a mounted summary without replacing any of its real composition. */
function SummaryHandleReader({
  capture,
}: {
  readonly capture: (handle: FormHandle) => void;
}): null {
  const handle = useForm();
  useLayoutEffect(() => {
    capture(handle);
  }, [capture, handle]);
  return null;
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

  it('marks the control for a fieldId-only host issue, clears on removal, and does not mark the summary invalid for record-level extras', () => {
    const field: CompiledField = {
      fieldId: 'f_note',
      primitive: 'string',
      control: 'text',
      labelKey: 'l.note',
    };
    const schema = schemaOf({
      schemaId: 'marks_field_id_only_host_issue',
      fields: [field],
      layout: sectionOf(['f_note']),
    });
    const page = (hostIssue: boolean): ReactElement => (
      <FormProvider
        compiled={schema}
        initialValues={{ f_note: 'answered' }}
        access={[{ fieldId: 'f_note', access: 'read_write' }]}
        idPrefix={PREFIX}
        idFactory={seededIdFactory(PREFIX)}
        showErrors="touched"
      >
        <ErrorSummary
          fields={schema.fields}
          translate={labelOf}
          extraItems={
            hostIssue
              ? [
                  { fieldId: 'f_note', message: 'the note needs host approval' },
                  { message: 'the submission was rejected' },
                ]
              : []
          }
        />
        <RenderedForm fields={schema.fields} translate={labelOf} />
      </FormProvider>
    );

    const { rerender } = render(page(true));
    const input = screen.getByRole('textbox', { name: 'Stored note' });
    const summary = screen.getByRole('alert');

    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('data-summary-invalid')).toBe('');
    expect(summary.getAttribute('aria-invalid')).toBeNull();
    expect(summary.getAttribute('data-summary-invalid')).toBeNull();

    rerender(page(false));

    expect(screen.queryByRole('alert')).toBeNull();
    expect(input.getAttribute('aria-invalid')).toBe('false');
    expect(input.getAttribute('data-summary-invalid')).toBeNull();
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

/**
 * A decided check is a failure even while the reveal policy is holding it off its control, and a
 * requirement nobody has answered is still a question.
 *
 * The reader is told which is which by the region itself (an alert with a heading, or a polite
 * status), by the words an item uses, and by where the item links: the exact control the reader
 * has to act on, at this field's own row when the failure is one row's.
 */
describe('the summary states what kind of obstacle it announces', () => {
  const SCORE_FIELDS: readonly CompiledField[] = [
    { fieldId: 'f_score', primitive: 'integer', control: 'integer', labelKey: 'l.score' },
    { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' },
  ];

  /** A check that reads only its own field, so nothing else has to be answered first. */
  const SCORE_RULE: CompiledRule = {
    ruleId: 'r_score_low',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_score',
    evaluateOn: 'client',
    severity: 'block',
    messageKey: 'm.score_low',
    expr: {
      kind: 'compare',
      op: '>=',
      args: [
        { kind: 'path', path: 'f_score' },
        { kind: 'literal', domain: 'integer', value: 3 },
      ],
    },
  };

  /** A requirement the artifact wrote no words for, so the host's own sentence is the fallback. */
  const SILENT_REQUIREMENT = silentRequirementRule('f_note');

  /** The summary's line stating exactly this sentence, whether it is painted as a link or as text. */
  function summaryLine(text: string): HTMLElement {
    for (const line of document.querySelectorAll<HTMLElement>('[data-error-summary] li')) {
      if (line.textContent === text) return line;
    }
    throw new Error(`the summary states no line reading ${text}`);
  }

  function summaryRegion(): HTMLElement {
    const region = document.querySelector<HTMLElement>('[data-error-summary]');
    if (region === null) throw new Error('the summary was not painted');
    return region;
  }

  it('announces a failing check as an alert before its control is visited', () => {
    mountSummary(
      schemaOf({
        schemaId: 'summary_decided_check',
        fields: SCORE_FIELDS,
        layout: sectionOf(['f_score', 'f_note']),
        rules: [SCORE_RULE, requiredRule('f_note')],
      }),
      { initialValues: { f_score: 1, f_note: null }, showErrors: 'touched' },
    );

    const region = summaryRegion();
    // The check decided against the record, so the region is an alert with its heading even
    // though the policy has not yet put the sentence inside the control's own field.
    expect(region.getAttribute('role')).toBe('alert');
    expect(region.getAttribute('aria-live')).toBe('assertive');
    expect(region.querySelector('.ax-summary-title')?.textContent).toBe(
      formCopy('en').summaryHeading(),
    );

    // The failing check is stated in its own words and links at the control it is about, so the
    // announcement is the reader's way into the exact answer that needs changing.
    const checkId = fieldDomId(PREFIX, 'f_score');
    expect(
      summaryLine(`${labelOf('l.score')}: ${labelOf('m.score_low')}`)
        .querySelector('a')
        ?.getAttribute('href'),
    ).toBe(`#${checkId}`);
    expect(document.getElementById(checkId)?.getAttribute('aria-invalid')).toBe('true');
  });

  it('announces a submission gate before submit reveal', () => {
    const gate: CompiledRule = {
      ruleId: 'r_approval',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      expr: TRUE,
      gate: {
        hard: true,
        items: [
          {
            itemId: 'i_approval',
            expr: { kind: 'literal', domain: 'boolean', value: false },
            messageKey: 'm.gate',
          },
        ],
      },
    };
    mountSummary(
      schemaOf({
        schemaId: 'summary_decided_gate',
        fields: SCORE_FIELDS,
        layout: sectionOf(['f_score']),
        rules: [gate],
      }),
      { initialValues: { f_score: 3 }, showErrors: 'submit' },
    );

    expect(summaryRegion().getAttribute('role')).toBe('alert');
    // A gate speaks about the record, so its sentence has no control link to invent.
    expect(summaryLine(labelOf('m.gate')).querySelector('a')).toBeNull();
  });

  it('announces scale and expected-row-count failures before submit reveal', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_amount',
        primitive: 'decimal',
        control: 'decimal',
        labelKey: 'l.amount',
        maxScale: 1,
        maxScaleMessageKey: 'm.amount_scale',
      },
      {
        fieldId: 'f_items',
        primitive: 'array',
        control: 'tags',
        items: { primitive: 'string' },
        labelKey: 'l.kitchen_items',
        rowKey: { mode: 'assigned' },
        rowsFrom: { kind: 'literal', domain: 'integer', value: 2 },
        rowsFromSource: '2',
      },
    ];
    mountSummary(
      schemaOf({
        schemaId: 'summary_decided_declared_constraints',
        fields,
        layout: sectionOf(['f_amount', 'f_items']),
      }),
      { initialValues: { f_amount: '1.25', f_items: ['one'] }, showErrors: 'submit' },
    );

    expect(summaryRegion().getAttribute('role')).toBe('alert');
    expect(summaryLine(labelOf('m.amount_scale')).querySelector('a')?.getAttribute('href')).toBe(
      `#${fieldDomId(PREFIX, 'f_amount')}`,
    );
    expect(
      summaryLine(formCopy('en').rowCount(labelOf('l.kitchen_items'), 2, 1, '2'))
        .querySelector('a')
        ?.getAttribute('href'),
    ).toBe(`#${fieldDomId(PREFIX, 'f_items')}`);
  });

  it('keeps a requirement nobody has answered a polite status', () => {
    mountSummary(
      schemaOf({
        schemaId: 'summary_unanswered_requirement',
        fields: SCORE_FIELDS,
        layout: sectionOf(['f_note']),
        rules: [SILENT_REQUIREMENT],
      }),
      { initialValues: { f_note: null }, showErrors: 'touched' },
    );

    const region = summaryRegion();
    expect(region.getAttribute('role')).toBe('status');
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.querySelector('.ax-summary-title')).toBeNull();
    // The reader has nothing to correct yet, so the line asks in the host's own words.
    expect(summaryLine(formCopy('en').notAnswered(labelOf('l.note')))).not.toBeNull();
  });

  it('states one required sentence in the control and in the summary', () => {
    mountSummary(
      schemaOf({
        schemaId: 'summary_required_sentence',
        fields: SCORE_FIELDS,
        layout: sectionOf(['f_note']),
        rules: [requiredRule('f_note')],
      }),
      { initialValues: { f_note: null }, showErrors: 'always' },
    );

    // The artifact declared the sentence, so both surfaces state it: a control and the summary
    // that names it may not accuse the reader in two different sets of words.
    const inline = document.querySelector('[data-binding="f_note"] .ax-error');
    expect(inline?.textContent).toBe(labelOf('m.required'));
    expect(summaryLine(labelOf('m.required'))).not.toBeNull();
  });

  it('names a nested member and links a repeating row failure at the row control', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_kitchen',
        primitive: 'record',
        labelKey: 'l.kitchen',
        fields: [
          {
            fieldId: 'f_kitchen_note',
            primitive: 'string',
            control: 'text',
            labelKey: 'l.kitchen_note',
          },
        ],
      },
      {
        fieldId: 'f_items',
        primitive: 'array',
        labelKey: 'l.kitchen_items',
        rowKey: { mode: 'natural', fieldId: 'f_item_code' },
        fields: [
          { fieldId: 'f_item_code', primitive: 'string', control: 'text' },
          { fieldId: 'f_item_qty', primitive: 'integer', control: 'integer', labelKey: 'l.qty' },
        ],
      },
    ];
    /** One row's own check: the shape the corpus declares for a member of a repeating record. */
    const itemRule: CompiledRule = {
      ruleId: 'r_item_qty_low',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_items',
      targetFieldId: 'f_item_qty',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'm.qty_low',
      expr: {
        kind: 'or',
        args: [
          { kind: 'call', op: 'empty', args: [{ kind: 'path', path: '$it.f_item_qty' }] },
          {
            kind: 'compare',
            op: '>=',
            args: [
              { kind: 'path', path: '$it.f_item_qty' },
              { kind: 'literal', domain: 'integer', value: 1 },
            ],
          },
        ],
      },
    };
    mountSummary(
      schemaOf({
        schemaId: 'summary_nested_targets',
        fields,
        layout: sectionOf(['f_kitchen', 'f_items']),
        rules: [silentRequirementRule('f_kitchen_note'), itemRule],
      }),
      {
        initialValues: {
          f_kitchen: { f_kitchen_note: null },
          f_items: [{ f_item_code: 'aa', f_item_qty: 0 }],
        },
        showErrors: 'touched',
      },
    );

    expect(summaryRegion().getAttribute('role')).toBe('alert');
    // A requirement on a nested record's member names that member: the label is resolved through
    // the declaration, and the question is still asked in the host's words.
    expect(summaryLine(formCopy('en').notAnswered(labelOf('l.kitchen_note')))).not.toBeNull();
    // One row's failure links at that row's own control, so the reader lands on the answer that
    // is wrong rather than on the list it belongs to.
    const rowInputId = fieldDomId(PREFIX, fieldKey({ fieldId: 'f_item_qty', rowKey: 'aa' }));
    const rowLine = summaryLine(`${labelOf('l.qty')}: ${labelOf('m.qty_low')}`);
    expect(rowLine.querySelector('a')?.getAttribute('href')).toBe(`#${rowInputId}`);
    const target = document.getElementById(rowInputId);
    expect(target?.closest('[data-row]')?.getAttribute('data-row')).toBe('aa');
  });
});

describe('the summary follows a row renamed in place', () => {
  /** One repeating record whose rows are named by a cell, with a required sibling. */
  const ROOMS: readonly CompiledField[] = [
    {
      fieldId: 'f_rooms',
      primitive: 'array',
      labelKey: 'l.room',
      rowKey: { mode: 'natural', fieldId: 'f_room_code' },
      fields: [
        { fieldId: 'f_room_code', primitive: 'string', control: 'text', labelKey: 'l.room_code' },
        { fieldId: 'f_room_name', primitive: 'string', control: 'text', labelKey: 'l.room_name' },
      ],
    },
  ];

  /** The id one member of one row states, given the key that row holds. */
  function idOf(fieldId: string, rowKey: string): string {
    return fieldDomId(PREFIX, fieldKey({ fieldId, rowKey }));
  }

  it('re-addresses the summary, the label and the failure at the committed key', () => {
    let handle: FormHandle | undefined;
    mountSummary(
      schemaOf({
        schemaId: 'summary_renamed_row',
        fields: ROOMS,
        layout: sectionOf(['f_rooms']),
        rules: [requiredRule('f_room_name')],
      }),
      {
        initialValues: {
          f_rooms: [
            { f_room_code: 'row_1', f_room_name: null },
            { f_room_code: 'row_2', f_room_name: 'garage' },
          ],
        },
        showErrors: 'always',
        captureHandle: (next) => {
          handle = next;
        },
      },
    );

    const failingBefore = idOf('f_room_name', 'row_1');
    const entry = document.getElementById(failingBefore);
    if (entry === null) throw new Error('the failing entry is not painted');
    // The announcement names the same element the reader is in, so a repair starts there.
    expect(linkedTarget()).toBe(entry);

    // Rename the row in place: every committed id for that row moves, and the element does not.
    const keyEntry = document.getElementById(idOf('f_room_code', 'row_1'));
    if (!(keyEntry instanceof HTMLInputElement)) throw new Error('no key entry');
    fireEvent.change(keyEntry, { target: { value: 'row_1a' } });

    const failingAfter = idOf('f_room_name', 'row_1a');
    expect(handle?.getState().firstErrorBindingKey).toBe(
      fieldKey({ fieldId: 'f_room_name', rowKey: 'row_1a' }),
    );
    expect(document.getElementById(failingBefore)).toBeNull();
    expect(document.getElementById(idOf('f_room_code', 'row_1'))).toBeNull();
    // The same element under its new id: the control the failure is about did not remount.
    expect(document.getElementById(failingAfter)).toBe(entry);
    // The summary's target is `fieldDomId(idPrefix, firstErrorBindingKey)`, the binding key the
    // session reports as the first blocker, so the link states that answer.
    expect(linkedTarget()).toBe(entry);
    const link = document.querySelector('[data-error-summary] li a');
    expect(link?.getAttribute('href')).toBe(`#${failingAfter}`);
    // Every relation the control states is the one the new id answers: nothing points at the id
    // the row no longer holds.
    expect(document.querySelector(`label[for="${failingAfter}"]`)).not.toBeNull();
    const described = (entry.getAttribute('aria-describedby') ?? '').split(' ');
    const errorIdAfter = fieldErrorId(
      PREFIX,
      fieldKey({ fieldId: 'f_room_name', rowKey: 'row_1a' }),
    );
    expect(described).toContain(errorIdAfter);
    expect(document.getElementById(errorIdAfter)?.textContent).toBe(labelOf('m.required'));
    expect(
      document.getElementById(
        fieldErrorId(PREFIX, fieldKey({ fieldId: 'f_room_name', rowKey: 'row_1' })),
      ),
    ).toBeNull();
    // The untouched sibling keeps both the id and the element it was painted into.
    expect(document.getElementById(idOf('f_room_name', 'row_2'))).not.toBeNull();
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

describe('a summary card that lists a stored media reference', () => {
  const MEDIA = {
    id: 'm_photo_1',
    sha256: 'a'.repeat(64),
    mime: 'image/jpeg',
    byteSize: 4100,
    tags: [],
    status: 'CAPTURED',
  } as const;

  const MEDIA_SUMMARY_SCHEMA: CompiledSchema = {
    schemaId: 'summary_media_ref',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_photo', primitive: 'media_ref', control: 'media_capture', labelKey: 'l.photo' },
      {
        fieldId: 'f_gallery',
        primitive: 'array',
        control: 'tags',
        labelKey: 'l.gallery',
        rowKey: { mode: 'assigned' },
        items: { primitive: 'media_ref' },
      },
    ],
    rules: [],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [
          { kind: 'field', fieldId: 'f_photo', colSpan: 1 },
          { kind: 'field', fieldId: 'f_gallery', colSpan: 1 },
        ],
      },
      {
        kind: 'summary_card',
        titleKey: 'l.recap',
        readouts: [{ labelKey: 'l.photo_readout', value: { kind: 'path', path: 'f_photo' } }],
        fields: ['f_photo', 'f_gallery'],
      },
    ],
    messages: {},
  };

  it('states the friendly type and size, never the internal storage id', () => {
    const { container } = render(
      <FormProvider
        compiled={MEDIA_SUMMARY_SCHEMA}
        initialValues={{ f_photo: MEDIA, f_gallery: [MEDIA] }}
        access={[
          { fieldId: 'f_photo', access: 'read_write' },
          { fieldId: 'f_gallery', access: 'read_write' },
        ]}
        idPrefix="media-summary"
        idFactory={seededIdFactory('media-summary')}
      >
        <RenderedForm fields={MEDIA_SUMMARY_SCHEMA.fields} translate={(key) => key} />
      </FormProvider>,
    );
    const card = container.querySelector('[data-summary]');
    const text = card?.textContent ?? '';
    expect(text).not.toContain('m_photo_1');
    expect(text).toContain('JPEG · 4.1 KB');
    const cells = [...container.querySelectorAll('[data-summary] dd')].map(
      (cell) => cell.textContent,
    );
    expect(cells).toEqual(['JPEG · 4.1 KB', 'JPEG · 4.1 KB', 'JPEG · 4.1 KB']);
  });
});

describe('ErrorSummary refusal re-announcement and focus handoff', () => {
  const REFUSAL_SCHEMA = schemaOf({
    schemaId: 'summary_refusal_sequence',
    fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' }],
    layout: sectionOf(['f_note']),
    rules: [requiredRule('f_note')],
  });

  function SubmitControls({
    captureHandle,
  }: {
    readonly captureHandle: (handle: FormHandle) => void;
  }): ReactElement {
    const form = useForm();
    captureHandle(form);
    return (
      <button
        type="button"
        onClick={() => {
          void form.handleSubmit(() => undefined);
        }}
      >
        Submit
      </button>
    );
  }

  it('re-announces and re-focuses on repeated refusals with unchanged errors', async () => {
    let handle: FormHandle | undefined;
    const { container } = render(
      <FormProvider
        compiled={REFUSAL_SCHEMA}
        initialValues={{ f_note: null }}
        access={[{ fieldId: 'f_note', access: 'read_write' }]}
        idPrefix="repeat-refusal"
        idFactory={seededIdFactory('repeat-refusal')}
        showErrors="submit"
      >
        <ErrorSummary fields={undefined} extraItems={undefined} translate={labelOf} />
        <RenderedForm
          fields={undefined}
          locale={undefined}
          width={undefined}
          components={undefined}
          layout={undefined}
          translate={labelOf}
        />
        <SubmitControls
          captureHandle={(next) => {
            handle = next;
          }}
        />
      </FormProvider>,
    );
    const submit = container.querySelector('button');
    const input = container.querySelector<HTMLInputElement>('[data-binding="f_note"] input');
    if (submit === null || input === null) throw new Error('missing submit button or input');

    // First refusal announces and focuses the first invalid control.
    submit.focus();
    fireEvent.click(submit);
    await waitFor(() => {
      expect(document.activeElement).toBe(input);
    });
    const region = container.querySelector('[data-error-summary]');
    const firstList = region?.querySelector('ul');
    expect(firstList).not.toBeNull();

    // Moving focus back to the submit button and submitting unchanged errors again replaces the
    // list inside the persistent live region and moves focus back to the invalid control.
    submit.focus();
    expect(document.activeElement).toBe(submit);
    fireEvent.click(submit);
    await waitFor(() => {
      expect(document.activeElement).toBe(input);
    });
    expect(container.querySelector('[data-error-summary]')).toBe(region);
    expect(container.querySelector('[data-error-summary] ul')).not.toBe(firstList);

    // A refuse -> reset -> refuse sequence resets submitCount to 0, yet the next refusal still
    // moves focus and refreshes the announcement because it keys off verdictSequence.
    act(() => {
      handle?.reset({ f_note: null });
    });
    submit.focus();
    expect(document.activeElement).toBe(submit);
    fireEvent.click(submit);
    await waitFor(() => {
      expect(document.activeElement).toBe(input);
    });
  });
});

describe('ErrorSummary jump-to-field across collapsed sections and wizard steps', () => {
  const COLLAPSIBLE_SCHEMA: CompiledSchema = {
    schemaId: 'collapsible_jump',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_notes', primitive: 'string', control: 'text', labelKey: 'l.notes' }],
    rules: [
      {
        ruleId: 'r_notes_req',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_notes',
        evaluateOn: 'client',
        expr: { kind: 'literal', domain: 'boolean', value: true },
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.extra',
        columns: 1,
        collapsible: true,
        defaultExpanded: false,
        children: [{ kind: 'field', fieldId: 'f_notes', colSpan: 1 }],
      },
    ],
    messages: messagesOf({ 'l.extra': 'Extra details', 'l.notes': 'Notes' }),
  };

  function SubmitTrigger(): ReactElement {
    const form = useForm();
    return (
      <button type="button" onClick={() => void form.handleSubmit(() => undefined)}>
        Submit
      </button>
    );
  }

  it('auto-expands a collapsed section and focuses the target on summary click and post-submit', () => {
    render(
      <FormCopyContext.Provider value={formCopy('en')}>
        <FormProvider
          compiled={COLLAPSIBLE_SCHEMA}
          initialValues={{ f_notes: null }}
          access={[{ fieldId: 'f_notes', access: 'read_write' }]}
          showErrors="always"
          idPrefix="col"
          idFactory={seededIdFactory('col')}
        >
          <ErrorSummary
            fields={COLLAPSIBLE_SCHEMA.fields}
            translate={(key) => ({ 'l.extra': 'Extra details', 'l.notes': 'Notes' })[key] ?? key}
          />
          <RenderedForm
            fields={COLLAPSIBLE_SCHEMA.fields}
            translate={(key) => ({ 'l.extra': 'Extra details', 'l.notes': 'Notes' })[key] ?? key}
          />
          <SubmitTrigger />
        </FormProvider>
      </FormCopyContext.Provider>,
    );

    const toggle = screen.getByRole('button', { name: /Show Extra details/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    const link = screen.getByRole('link', { name: /Notes/ });
    fireEvent.click(link);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const notesInput = document.querySelector<HTMLInputElement>('[data-binding="f_notes"] input');
    expect(document.activeElement).toBe(notesInput);

    // Collapse again and verify post-submit focus auto-expands and focuses the invalid field.
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(notesInput);
  });

  const WIZARD_SCHEMA: CompiledSchema = {
    schemaId: 'wizard_jump',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_first', primitive: 'string', control: 'text', labelKey: 'l.first' },
      { fieldId: 'f_second', primitive: 'string', control: 'text', labelKey: 'l.second' },
    ],
    rules: [
      {
        ruleId: 'r_first_req',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_first',
        evaluateOn: 'client',
        expr: { kind: 'literal', domain: 'boolean', value: true },
      },
      {
        ruleId: 'r_second_req',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_second',
        evaluateOn: 'client',
        expr: { kind: 'literal', domain: 'boolean', value: true },
      },
    ],
    layout: [
      {
        kind: 'wizard',
        children: [
          {
            kind: 'step',
            stepId: 's_one',
            titleKey: 'l.s1',
            columns: 1,
            children: [{ kind: 'field', fieldId: 'f_first', colSpan: 1 }],
          },
          {
            kind: 'step',
            stepId: 's_two',
            titleKey: 'l.s2',
            columns: 1,
            children: [{ kind: 'field', fieldId: 'f_second', colSpan: 1 }],
          },
        ],
      },
    ],
    messages: messagesOf({
      'l.s1': 'Step one',
      'l.s2': 'Step two',
      'l.first': 'First name',
      'l.second': 'Second name',
    }),
  };

  function StepNav(): ReactElement {
    const wizard = useWizard();
    return (
      <button type="button" onClick={() => wizard.next()}>
        Next step
      </button>
    );
  }

  it('switches to a reachable wizard step and focuses the target control from ErrorSummary', () => {
    const labels: Readonly<Record<string, string>> = {
      'l.s1': 'Step one',
      'l.s2': 'Step two',
      'l.first': 'First name',
      'l.second': 'Second name',
    };
    render(
      <FormCopyContext.Provider value={formCopy('en')}>
        <FormProvider
          compiled={WIZARD_SCHEMA}
          initialValues={{ f_first: null, f_second: null }}
          access={[
            { fieldId: 'f_first', access: 'read_write' },
            { fieldId: 'f_second', access: 'read_write' },
          ]}
          showErrors="always"
          idPrefix="wiz"
          idFactory={seededIdFactory('wiz')}
        >
          <ErrorSummary fields={WIZARD_SCHEMA.fields} translate={(key) => labels[key] ?? key} />
          <RenderedForm fields={WIZARD_SCHEMA.fields} translate={(key) => labels[key] ?? key} />
          <StepNav />
        </FormProvider>
      </FormCopyContext.Provider>,
    );

    // Step 1 is currently blocked; clicking Step 2's summary link must not bypass gating.
    const secondLink = screen.getByRole('link', { name: /Second name/ });
    fireEvent.click(secondLink);
    expect(document.querySelector('[data-step="s_one"]')).not.toBeNull();

    // Fill Step 1 so Step 2 becomes reachable, then jump directly to Step 2 via the summary link.
    const firstInput = document.querySelector<HTMLInputElement>('[data-binding="f_first"] input');
    if (firstInput === null) throw new Error('missing f_first input');
    fireEvent.change(firstInput, { target: { value: 'Ada' } });
    fireEvent.click(screen.getByRole('link', { name: /Second name/ }));
    expect(document.querySelector('[data-step="s_two"]')).not.toBeNull();
    const secondInput = document.querySelector<HTMLInputElement>('[data-binding="f_second"] input');
    expect(document.activeElement).toBe(secondInput);
  });
});
