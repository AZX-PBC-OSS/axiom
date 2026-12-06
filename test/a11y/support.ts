/**
 * Shared fixtures for the accessibility lane.
 *
 * The React package is headless: it renders no markup, so every case here mounts a small
 * host adapter that follows the documented contract in `docs/integration/host-a-form.md`
 * (a `<label htmlFor={a11y.controlId}>`, `aria-describedby` on the failure's own id, and a
 * `role="alert"` summary). The adapter is deliberately minimal; what it proves is that the
 * binding hands a host everything the relation needs, and that two bindings never hand it
 * the same id.
 *
 * The React packages are the lane's own dev dependencies, so the host adapter imports them the
 * way an adopter does. The Axiom packages resolve to their built entry points, which is what the
 * rest of the suite exercises too.
 */
import { createElement } from 'react';
import type {
  AccessEntry,
  CompiledField,
  CompiledMessage,
  CompiledSchema,
  MessageNode,
  WireValue,
} from '@azx-pbc/axiom-runtime';

export { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
export { createElement } from 'react';
export { Fragment, StrictMode, useEffect, useState } from 'react';
export { renderToString } from 'react-dom/server';
export { hydrateRoot } from 'react-dom/client';

/** A terse element factory, so an adapter reads as markup without a JSX transform. */
export const e = createElement;

/** The field ids the fixture declares, so a test names one instead of spelling it twice. */
export const FIELDS = {
  name: 'f_name',
  note: 'f_note',
  qty: 'f_qty',
  hiddenRequired: 'f_hidden_required',
  hiddenValidate: 'f_hidden_validate',
  disabled: 'f_disabled',
  readOnly: 'f_readonly',
  masked: 'f_masked',
  flag: 'f_flag',
  deferred: 'f_deferred',
  rows: 'f_rows',
  emptyRows: 'f_empty_rows',
  unicodeRows: 'f_unicode_rows',
} as const;

const rowMember = (fieldId: string): CompiledField => ({
  fieldId,
  primitive: 'string',
  control: 'text',
});

/**
 * One artifact exercising the states a control announces.
 *
 * - `f_note` is required and carries help text, so its description and failure ids both exist.
 * - `f_hidden_required` is required but a `visible` rule decides it never shows.
 * - `f_hidden_validate` fails a blocking `validate` rule but is hidden.
 * - `f_disabled` fails an `enabled` rule; `f_readonly` is projected `read_only`; `f_masked` is
 *   `masked` and therefore has a host display string.
 * - `f_rows` is a natural-key array, so row keys are user text and are percent-encoded into ids.
 * - `f_empty_rows` starts with no rows, the zero-row state a list must render without inventing
 *   an identifier.
 * - `f_unicode_rows` holds keys in two scripts, an emoji sequence, and the two keys the id
 *   scheme must keep apart: `r1` and `r1.error`.
 */
export const SCHEMA: CompiledSchema = {
  schemaId: 'a11y_lane_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    { fieldId: FIELDS.name, primitive: 'string', control: 'text', labelKey: 'field.name' },
    {
      fieldId: FIELDS.note,
      primitive: 'string',
      control: 'text',
      labelKey: 'field.note',
      descriptionKey: 'field.note.help',
    },
    { fieldId: FIELDS.qty, primitive: 'integer', control: 'integer', labelKey: 'field.qty' },
    {
      fieldId: FIELDS.hiddenRequired,
      primitive: 'string',
      control: 'text',
      labelKey: 'field.hidden_required',
    },
    {
      fieldId: FIELDS.hiddenValidate,
      primitive: 'string',
      control: 'text',
      labelKey: 'field.hidden_validate',
    },
    { fieldId: FIELDS.disabled, primitive: 'string', control: 'text', labelKey: 'field.disabled' },
    { fieldId: FIELDS.readOnly, primitive: 'string', control: 'text', labelKey: 'field.readonly' },
    { fieldId: FIELDS.masked, primitive: 'string', control: 'text', labelKey: 'field.masked' },
    { fieldId: FIELDS.flag, primitive: 'boolean', control: 'checkbox', labelKey: 'field.flag' },
    { fieldId: FIELDS.deferred, primitive: 'string', control: 'text', labelKey: 'field.deferred' },
    {
      fieldId: FIELDS.rows,
      primitive: 'array',
      labelKey: 'field.rows',
      rowKey: { mode: 'natural', fieldId: 'f_row_id' },
      fields: [
        { fieldId: 'f_row_id', primitive: 'string', control: 'text', labelKey: 'field.row_id' },
        {
          fieldId: 'f_row_qty',
          primitive: 'integer',
          control: 'integer',
          labelKey: 'field.row_qty',
        },
      ],
    },
    {
      fieldId: FIELDS.emptyRows,
      primitive: 'array',
      labelKey: 'field.empty_rows',
      rowKey: { mode: 'natural', fieldId: 'f_empty_id' },
      fields: [
        { fieldId: 'f_empty_id', primitive: 'string', control: 'text', labelKey: 'field.empty_id' },
        {
          fieldId: 'f_empty_value',
          primitive: 'string',
          control: 'text',
          labelKey: 'field.empty_value',
        },
      ],
    },
    {
      fieldId: FIELDS.unicodeRows,
      primitive: 'array',
      labelKey: 'field.unicode_rows',
      rowKey: { mode: 'natural', fieldId: 'f_unicode_id' },
      fields: [rowMember('f_unicode_id'), rowMember('f_unicode_value')],
    },
  ],
  rules: [
    {
      ruleId: 'r_note_required',
      kind: 'required',
      scope: 'field',
      fieldId: FIELDS.note,
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
    {
      ruleId: 'r_hidden_required',
      kind: 'required',
      scope: 'field',
      fieldId: FIELDS.hiddenRequired,
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
    {
      ruleId: 'r_hidden_required_visible',
      kind: 'visible',
      scope: 'field',
      fieldIds: [FIELDS.hiddenRequired],
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: false },
    },
    {
      ruleId: 'r_hidden_validate_rule',
      kind: 'validate',
      scope: 'field',
      fieldId: FIELDS.hiddenValidate,
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'rule.hidden_validate',
      expr: { kind: 'literal', domain: 'boolean', value: false },
    },
    {
      ruleId: 'r_hidden_validate_visible',
      kind: 'visible',
      scope: 'field',
      fieldIds: [FIELDS.hiddenValidate],
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: false },
    },
    {
      ruleId: 'r_disabled',
      kind: 'enabled',
      scope: 'field',
      fieldId: FIELDS.disabled,
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: false },
    },
    {
      ruleId: 'r_unicode_value_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_unicode_value',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
    {
      ruleId: 'r_deferred',
      kind: 'validate',
      scope: 'field',
      fieldId: FIELDS.deferred,
      severity: 'block',
      evaluateOn: 'server',
      messageKey: 'rule.deferred',
      expr: { kind: 'literal', domain: 'boolean', value: false },
    },
  ],
  messages: {
    'field.name': { en: 'Name' },
    'field.note': { en: 'Note' },
    'field.note.help': { en: 'A short note' },
    'field.qty': { en: 'Quantity' },
    'field.hidden_required': { en: 'Hidden required' },
    'field.hidden_validate': { en: 'Hidden validate' },
    'field.disabled': { en: 'Disabled field' },
    'field.readonly': { en: 'Read only field' },
    'field.masked': { en: 'Masked field' },
    'field.flag': { en: 'Flag' },
    'field.deferred': { en: 'Deferred field' },
    'field.rows': { en: 'Lines' },
    'field.row_id': { en: 'Line id' },
    'field.row_qty': { en: 'Line quantity' },
    'field.empty_rows': { en: 'Empty lines' },
    'field.empty_id': { en: 'Empty line id' },
    'field.empty_value': { en: 'Empty line value' },
    'field.unicode_rows': { en: 'Unicode lines' },
    'rule.hidden_validate': { en: 'Never valid' },
    'rule.deferred': { en: 'Checked on the server' },
  },
};

/** Every declared field and member, writable except the two the fixture intends otherwise. */
export const ACCESS: readonly AccessEntry[] = [
  { fieldId: FIELDS.name, access: 'read_write' },
  { fieldId: FIELDS.note, access: 'read_write' },
  { fieldId: FIELDS.qty, access: 'read_write' },
  { fieldId: FIELDS.hiddenRequired, access: 'read_write' },
  { fieldId: FIELDS.hiddenValidate, access: 'read_write' },
  { fieldId: FIELDS.disabled, access: 'read_write' },
  { fieldId: FIELDS.readOnly, access: 'read_only' },
  { fieldId: FIELDS.masked, access: 'masked' },
  { fieldId: FIELDS.flag, access: 'read_only' },
  { fieldId: FIELDS.deferred, access: 'read_write' },
  { fieldId: FIELDS.rows, access: 'read_write' },
  { fieldId: 'f_row_id', access: 'read_write' },
  { fieldId: 'f_row_qty', access: 'read_write' },
  { fieldId: FIELDS.emptyRows, access: 'read_write' },
  { fieldId: 'f_empty_id', access: 'read_write' },
  { fieldId: 'f_empty_value', access: 'read_write' },
  { fieldId: FIELDS.unicodeRows, access: 'read_write' },
  { fieldId: 'f_unicode_id', access: 'read_write' },
  { fieldId: 'f_unicode_value', access: 'read_write' },
];

/** The starting record. The two unicode rows exercise non-ASCII and suffix-collision ids. */
export const VALUES: Readonly<Record<string, WireValue>> = {
  f_flag: true,
  f_rows: [
    { f_row_id: 'r1', f_row_qty: 1 },
    { f_row_id: 'kitchen island', f_row_qty: 2 },
  ],
  f_empty_rows: [],
  f_unicode_rows: [
    { f_unicode_id: 'مطبخ', f_unicode_value: 'arabic' },
    { f_unicode_id: '👩🏽‍🍳', f_unicode_value: 'emoji' },
    // Left empty on purpose: this row's required failure is the error element whose id
    // the forged-suffix row below reuses as its control id.
    { f_unicode_id: 'r1' },
    { f_unicode_id: 'r1.error', f_unicode_value: 'forged suffix' },
  ],
};

/** The text a host would resolve the fixture's label keys to. */
const TRANSLATIONS: Readonly<Record<string, string>> = Object.freeze({
  'field.name': 'Name',
  'field.note': 'Note',
  'field.note.help': 'A short note',
  'field.qty': 'Quantity',
  'field.hidden_required': 'Hidden required',
  'field.hidden_validate': 'Hidden validate',
  'field.disabled': 'Disabled field',
  'field.readonly': 'Read only field',
  'field.masked': 'Masked field',
  'field.flag': 'Flag',
  'field.deferred': 'Deferred field',
  'field.rows': 'Lines',
  'field.row_id': 'Line id',
  'field.row_qty': 'Line quantity',
  'field.empty_rows': 'Empty lines',
  'field.empty_id': 'Empty line id',
  'field.empty_value': 'Empty line value',
  'field.unicode_rows': 'Unicode lines',
  f_unicode_id: 'Unicode line id',
  f_unicode_value: 'Unicode line value',
  'rule.hidden_validate': 'Never valid',
});

/** One message key's text in this suite's renderers. */
export function translate(key: string): string {
  return TRANSLATIONS[key] ?? key;
}

/** One compiled message with no arguments, in one locale. */
export function textMessage(locale: string, text: string): CompiledMessage {
  return { source: text, locale, nodes: [{ kind: 'content', value: text }] };
}

/** One compiled message that is a single plural over `count`, per locale's own branches. */
export function pluralMessage(
  locale: string,
  cases: Readonly<Record<string, readonly MessageNode[]>>,
): CompiledMessage {
  return {
    source: '{count, plural, ...}',
    locale,
    nodes: [{ kind: 'plural', name: 'count', offset: 0, cases }],
  };
}

/** The message node `# count` in a plural branch. */
export const POUND = (suffix: string): readonly MessageNode[] => [
  { kind: 'pound' },
  { kind: 'content', value: suffix },
];

/** A wizard whose middle step the presentation channel hides. */
export const WIZARD_SCHEMA: CompiledSchema = {
  schemaId: 'a11y_lane_wizard',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [{ fieldId: FIELDS.name, primitive: 'string', control: 'text', labelKey: 'field.name' }],
  layout: [
    {
      kind: 'wizard',
      children: [
        {
          kind: 'step',
          stepId: 's_one',
          titleKey: 'step.one',
          columns: 1,
          children: [
            { kind: 'field', fieldId: FIELDS.name, colSpan: 1 },
            { kind: 'heading', titleKey: 'step.one.body' },
          ],
        },
        {
          kind: 'step',
          stepId: 's_hidden',
          titleKey: 'step.hidden',
          columns: 1,
          visibleWhen: { kind: 'literal', domain: 'boolean', value: false },
          children: [{ kind: 'heading', titleKey: 'step.hidden.body' }],
        },
        {
          kind: 'step',
          stepId: 's_three',
          titleKey: 'step.three',
          columns: 1,
          children: [{ kind: 'heading', titleKey: 'step.three.body' }],
        },
      ],
    },
  ],
  messages: {
    'field.name': { en: textMessage('en', 'Name') },
    'step.one': { en: textMessage('en', 'Start') },
    'step.one.body': { en: textMessage('en', 'First page') },
    'step.hidden': { en: textMessage('en', 'Never shown') },
    'step.hidden.body': { en: textMessage('en', 'Hidden page') },
    'step.three': { en: textMessage('en', 'Finish') },
    'step.three.body': { en: textMessage('en', 'Last page') },
  },
};

/** A form whose catalogue is complete in three locales, one of them six-form Arabic. */
export const LOCALE_SCHEMA: CompiledSchema = {
  schemaId: 'a11y_lane_locales',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en', 'es', 'ar'],
  defaultLocale: 'en',
  fields: [{ fieldId: FIELDS.note, primitive: 'string', control: 'text', labelKey: 'field.note' }],
  messages: {
    'field.note': {
      en: textMessage('en', 'Note'),
      es: textMessage('es', 'Nota'),
      ar: textMessage('ar', 'ملاحظة'),
    },
    'rule.count': {
      en: pluralMessage('en', { one: POUND(' note'), other: POUND(' notes') }),
      es: pluralMessage('es', { one: POUND(' nota'), other: POUND(' notas') }),
      // Arabic distinguishes all six CLDR cardinal categories.
      ar: pluralMessage('ar', {
        zero: POUND(' ملاحظة'),
        one: POUND(' ملاحظة واحدة'),
        two: POUND(' ملاحظتان'),
        few: POUND(' ملاحظات'),
        many: POUND(' ملاحظة'),
        other: POUND(' ملاحظة'),
      }),
    },
  },
};

/**
 * One artifact whose layout carries every structural id a host emits.
 *
 * A section with a collapsible body, a heading, a SOP block, a summary card, a wizard, a step and
 * a group: each of those paints a heading or a region, so each is a place two providers over one
 * artifact would share an id if the host derived it from the layout node alone.
 */
export const LAYOUT_SCHEMA: CompiledSchema = {
  schemaId: 'a11y_lane_layout',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    {
      fieldId: FIELDS.note,
      primitive: 'string',
      control: 'text',
      labelKey: 'field.note',
      descriptionKey: 'field.note.help',
    },
    { fieldId: FIELDS.name, primitive: 'string', control: 'text', labelKey: 'field.name' },
  ],
  layout: [
    {
      kind: 'section',
      sectionId: 's_details',
      titleKey: 'section.details',
      descriptionKey: 'section.details.hint',
      columns: 1,
      collapsible: true,
      children: [
        { kind: 'heading', titleKey: 'heading.intro', textKey: 'heading.intro.body' },
        { kind: 'sop_block', titleKey: 'sop.how', textKey: 'sop.how.body' },
        { kind: 'field', fieldId: FIELDS.note, colSpan: 1 },
        {
          kind: 'summary_card',
          titleKey: 'summary.card',
          readouts: [{ labelKey: 'summary.note', value: { kind: 'path', path: FIELDS.note } }],
          fields: [FIELDS.name],
        },
      ],
    },
    {
      kind: 'wizard',
      children: [
        {
          kind: 'step',
          stepId: 's_one',
          titleKey: 'step.one',
          columns: 1,
          children: [
            { kind: 'field', fieldId: FIELDS.name, colSpan: 1 },
            {
              kind: 'group',
              titleKey: 'group.one',
              columns: 1,
              children: [
                {
                  kind: 'callout',
                  tone: 'info',
                  titleKey: 'callout.title',
                  textKey: 'callout.body',
                },
              ],
            },
          ],
        },
      ],
    },
  ],
  messages: {
    'field.name': { en: 'Name' },
    'field.note': { en: 'Note' },
    'field.note.help': { en: 'A short note' },
    'section.details': { en: 'Your details' },
    'section.details.hint': { en: 'Everything here is optional' },
    'heading.intro': { en: 'Before you start' },
    'heading.intro.body': { en: 'Have your reference ready.' },
    'sop.how': { en: 'How this works' },
    'sop.how.body': { en: 'We read the form in order.' },
    'summary.card': { en: 'Summary' },
    'summary.note': { en: 'Note' },
    'step.one': { en: 'Your name' },
    'group.one': { en: 'A note' },
    'callout.title': { en: 'Remember' },
    'callout.body': { en: 'You can change this later.' },
    'field.note.required': { en: 'Note is required' },
  },
};

/** The record {@link LAYOUT_SCHEMA} starts with: one value the summary card can read. */
export const LAYOUT_VALUES: Readonly<Record<string, WireValue>> = {
  f_name: 'Ada',
  f_note: '',
};

/** Every field {@link LAYOUT_SCHEMA} declares is writable. */
export const LAYOUT_ACCESS: readonly AccessEntry[] = [
  { fieldId: FIELDS.name, access: 'read_write' },
  { fieldId: FIELDS.note, access: 'read_write' },
];
