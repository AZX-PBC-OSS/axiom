// @vitest-environment jsdom
import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import type { CompiledField, CompiledRule, CompiledSchema, ExprNode } from '@azx-pbc/axiom-runtime';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FormCopyContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';

/**
 * What the page says about each access state, read from the DOM a reader meets.
 *
 * The matrix is the one `docs/integration/host-a-form.md` states: a masked value is static, a
 * redacted `read_only` value keeps an ordinary control but states the handoff, a stored `write_only`
 * value the runtime reports fillable is an empty blind-write control the reader may replace (and one
 * it reports unfillable stays static), an empty `write_only` value is the control's to fill, a
 * session-written one reads back without a required mark, and a hidden field renders nothing. None
 * of the settled arms carries a required mark, because a requirement the page cannot settle is not
 * one it announces. The runtime answers; this adapter must not invent a second reading.
 */

afterEach(cleanup);

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const FALSE: ExprNode = { kind: 'literal', domain: 'boolean', value: false };

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_masked', primitive: 'string', control: 'text', labelKey: 'l.masked' },
  { fieldId: 'f_redacted', primitive: 'string', control: 'text', labelKey: 'l.redacted' },
  { fieldId: 'f_stored', primitive: 'string', control: 'textarea', labelKey: 'l.stored' },
  { fieldId: 'f_blocked', primitive: 'string', control: 'textarea', labelKey: 'l.blocked' },
  { fieldId: 'f_session', primitive: 'string', control: 'textarea', labelKey: 'l.session' },
  { fieldId: 'f_empty', primitive: 'string', control: 'textarea', labelKey: 'l.empty' },
  { fieldId: 'f_null', primitive: 'string', control: 'textarea', labelKey: 'l.null' },
  { fieldId: 'f_hidden', primitive: 'string', control: 'text', labelKey: 'l.hidden' },
];

const RULES: readonly CompiledRule[] = [
  ...FIELDS.filter((field) => field.fieldId !== 'f_blocked').map(
    (field): CompiledRule => ({
      ruleId: `r_${field.fieldId}_required`,
      kind: 'required',
      scope: 'field',
      fieldId: field.fieldId,
      evaluateOn: 'client',
      expr: TRUE,
      messageKey: `m.${field.fieldId}`,
    }),
  ),
  // A stored `write_only` value the session may not replace: the enabled rule fails, so the
  // runtime reports the binding unfillable and the control stays static.
  {
    ruleId: 'r_f_blocked_enabled',
    kind: 'enabled',
    scope: 'field',
    fieldId: 'f_blocked',
    evaluateOn: 'client',
    expr: FALSE,
  },
];

const SCHEMA: CompiledSchema = {
  schemaId: 's_withheld_controls',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [...FIELDS],
  rules: [...RULES],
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
    'l.section': {
      en: { source: 'Handover', nodes: [{ kind: 'content', value: 'Handover' }], locale: 'en' },
    },
  },
};

function mount(): HTMLElement {
  const { container } = render(
    <FormCopyContext.Provider value={formCopy('en')}>
      <FormProvider
        compiled={SCHEMA}
        initialValues={{
          f_masked: 'masked-value',
          f_redacted: 'redacted-value',
          f_stored: 'stored secret',
          f_blocked: 'blocked secret',
          f_session: 'written here',
          f_null: null,
          f_hidden: 'hidden-value',
        }}
        access={[
          { fieldId: 'f_masked', access: 'masked' },
          { fieldId: 'f_redacted', access: 'read_only' },
          { fieldId: 'f_stored', access: 'write_only' },
          { fieldId: 'f_blocked', access: 'write_only' },
          { fieldId: 'f_session', access: 'write_only' },
          { fieldId: 'f_empty', access: 'write_only' },
          { fieldId: 'f_null', access: 'write_only' },
          { fieldId: 'f_hidden', access: 'hidden' },
        ]}
        redacted={[
          { fieldId: 'f_redacted' },
          { fieldId: 'f_masked' },
          { fieldId: 'f_stored' },
          { fieldId: 'f_blocked' },
        ]}
        sessionWrites={[{ fieldId: 'f_session' }]}
        maskedDisplay={{ f_masked: '••••' }}
        idPrefix="withheld"
        idFactory={seededIdFactory('withheld')}
        showErrors="always"
      >
        <RenderedForm fields={SCHEMA.fields} translate={(key) => key} />
      </FormProvider>
    </FormCopyContext.Provider>,
  );
  return container;
}

function fieldOf(container: HTMLElement, fieldId: string): HTMLElement {
  const field = container.querySelector<HTMLElement>(`[data-binding="${fieldId}"]`);
  if (field === null) throw new Error(`no control for ${fieldId}`);
  return field;
}

describe('the withheld access states the page paints', () => {
  it('paints a masked value as the host stand-in, states the handoff and marks nothing', () => {
    const masked = fieldOf(mount(), 'f_masked');
    expect(masked.hasAttribute('data-required')).toBe(false);
    expect(masked.getAttribute('data-deferred')).toBe('f_masked');
    expect(masked.querySelector('input')).toBeNull();
    expect(masked.querySelector('output')?.textContent).toContain('••••');
    expect(masked.querySelector('[data-withheld]')?.textContent?.trim()).toBe(
      'The server did not send this value.',
    );
    // The sentence beside it is the answer, not a placeholder in a box the reader could type in.
    expect(masked.querySelector('[data-deferred-note]')?.textContent).toContain(
      'The server did not send this value.',
    );
  });

  it('paints a redacted read-only value as an ordinary control, with no required mark', () => {
    const redacted = fieldOf(mount(), 'f_redacted');
    expect(redacted.hasAttribute('data-required')).toBe(false);
    expect(redacted.getAttribute('data-deferred')).toBe('f_redacted');
    const input = redacted.querySelector('input');
    if (input === null) throw new Error('the redacted control painted no input');
    expect(input.readOnly).toBe(true);
    expect(input.getAttribute('aria-required')).toBe('false');
    expect(redacted.querySelector('[data-deferred-note]')?.textContent).toContain(
      'The server did not send this value.',
    );
  });

  it('offers a blind write for a stored write-only value the access answer permits', () => {
    const stored = fieldOf(mount(), 'f_stored');
    expect(stored.hasAttribute('data-required')).toBe(false);
    expect(stored.getAttribute('data-deferred')).toBe('f_stored');
    expect(stored.hasAttribute('data-readonly')).toBe(false);
    // The stored value is never shown: the control starts empty and asks for a replacement the
    // server settles, so a blind write reveals nothing about what it replaces.
    expect(stored.textContent).not.toContain('stored secret');
    const textarea = stored.querySelector('textarea');
    if (textarea === null) throw new Error('the stored write-only control painted no textarea');
    expect(textarea.value).toBe('');
    expect(textarea.readOnly).toBe(false);
    expect(textarea.disabled).toBe(false);
    expect(textarea.getAttribute('aria-required')).toBe('false');
    const deferral = stored.querySelector<HTMLElement>('[data-deferred-note]');
    expect(deferral?.textContent).toContain('The server did not send this value.');
    expect(textarea.getAttribute('aria-describedby')?.split(/\s+/u)).toContain(deferral?.id);

    fireEvent.change(textarea, { target: { value: 'replacement typed blind' } });

    // The session's own write is delivered, so the deferral note describes a state that is no
    // longer true and the control shows the value the reader typed.
    expect(stored.querySelector('textarea')).toBe(textarea);
    expect(textarea.value).toBe('replacement typed blind');
    expect(stored.getAttribute('data-deferred')).toBeNull();
    expect(stored.querySelector('[data-deferred-note]')).toBeNull();
    expect(textarea.getAttribute('aria-describedby') ?? '').not.toContain('-deferred');
  });

  it('paints a stored write-only value it may not replace as static text', () => {
    const blocked = fieldOf(mount(), 'f_blocked');
    expect(blocked.hasAttribute('data-required')).toBe(false);
    expect(blocked.getAttribute('data-deferred')).toBe('f_blocked');
    expect(blocked.querySelector('input, textarea')).toBeNull();
    expect(blocked.querySelector('output')).not.toBeNull();
    expect(blocked.querySelector('[data-deferred-note]')?.textContent).toContain(
      'The server did not send this value.',
    );
    expect(blocked.textContent).not.toContain('blocked secret');
  });

  it('reads back a session-written write-only value without marking a settled requirement', () => {
    const session = fieldOf(mount(), 'f_session');
    expect(session.hasAttribute('data-required')).toBe(false);
    expect(session.hasAttribute('data-deferred')).toBe(false);
    const textarea = session.querySelector('textarea');
    if (textarea === null) throw new Error('the session-written control painted no textarea');
    expect(textarea.value).toBe('written here');
    expect(textarea.getAttribute('aria-required')).toBe('false');
    expect(textarea.readOnly).toBe(false);
  });

  it('offers the control an empty write-only value can fill, and marks the requirement', () => {
    const empty = fieldOf(mount(), 'f_empty');
    expect(empty.getAttribute('data-required')).toBe('');
    expect(empty.hasAttribute('data-deferred')).toBe(false);
    expect(empty.querySelector('[data-deferred-note]')).toBeNull();
    const textarea = empty.querySelector('textarea');
    if (textarea === null) throw new Error('the empty write-only control painted no textarea');
    expect(textarea.getAttribute('aria-required')).toBe('true');
    expect(textarea.readOnly).toBe(false);
  });

  it('offers the control an authored null write-only value can fill, and marks the requirement', () => {
    const empty = fieldOf(mount(), 'f_null');
    expect(empty.getAttribute('data-required')).toBe('');
    expect(empty.hasAttribute('data-deferred')).toBe(false);
    expect(empty.querySelector('[data-deferred-note]')).toBeNull();
    const textarea = empty.querySelector('textarea');
    if (textarea === null) throw new Error('the null write-only control painted no textarea');
    expect(textarea.getAttribute('aria-required')).toBe('true');
    expect(textarea.readOnly).toBe(false);
  });

  it('renders nothing for a hidden field, not even its label or a sentence', () => {
    const container = mount();
    expect(container.querySelector('[data-binding="f_hidden"]')).toBeNull();
    // The record's value never reaches the page either: no text node carries the withheld value.
    expect(container.textContent).not.toContain('hidden-value');
  });
});
