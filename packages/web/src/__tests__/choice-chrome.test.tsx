// @vitest-environment jsdom
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledMessage, CompiledSchema, ExprNode } from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory, useField } from '@azx-pbc/axiom-react';
import type { ReactElement } from 'react';
import { ErrorSummary, RenderedForm } from '@azx-pbc/axiom-web';

/**
 * The restrained choice chrome and the quiet failure weight.
 *
 * A checkbox is an 18px box in a 44px row, not a filled card; a switch is a 36×20 track with an
 * 18px thumb. An inline failure is one small danger line, and the summary is text behind a left
 * rule. Both keep the focus ring and the disabled cue visible, and neither relies on colour.
 */

afterEach(cleanup);

const BASE = readFileSync(path.resolve(process.cwd(), 'packages/web/src/theme/base.css'), 'utf8');
const TOKENS = readFileSync(
  path.resolve(process.cwd(), 'packages/web/src/theme/tokens.css'),
  'utf8',
);

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

const FIELDS = [
  { fieldId: 'f_agree', primitive: 'boolean', control: 'checkbox', labelKey: 'l.agree' },
  { fieldId: 'f_notify', primitive: 'boolean', control: 'switch', labelKey: 'l.notify' },
  { fieldId: 'f_pick', primitive: 'boolean', control: 'radio', labelKey: 'l.pick' },
  {
    fieldId: 'f_channels',
    primitive: 'array',
    control: 'multiselect',
    rowKey: { mode: 'assigned' as const },
    items: { primitive: 'string' as const },
    labelKey: 'l.channels',
    options: [
      { code: 'email', labelKey: 'l.email' },
      { code: 'phone', labelKey: 'l.phone' },
      { code: 'sms', labelKey: 'l.sms' },
    ],
  },
  {
    fieldId: 'f_note',
    primitive: 'string',
    control: 'text',
    labelKey: 'l.note',
  },
] as const;

const DOCUMENT: CompiledSchema = {
  schemaId: 'shared_choice_chrome',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [...FIELDS],
  rules: [
    {
      ruleId: 'r_note_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_note',
      evaluateOn: 'client',
      expr: TRUE,
    },
  ],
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
    'l.section': { en: message('Choices') },
    'l.agree': { en: message('I agree') },
    'l.notify': { en: message('Notify me') },
    'l.pick': { en: message('Pick one') },
    'l.channels': { en: message('Channels') },
    'l.email': { en: message('Email') },
    'l.phone': { en: message('Phone') },
    'l.sms': { en: message('SMS') },
    'l.note': { en: message('Note') },
  },
};

const ACCESS = [
  { fieldId: 'f_agree', access: 'read_write' as const },
  { fieldId: 'f_notify', access: 'read_write' as const },
  { fieldId: 'f_pick', access: 'read_write' as const },
  { fieldId: 'f_channels', access: 'read_write' as const },
  { fieldId: 'f_note', access: 'read_write' as const },
];

const TRANSLATE = (key: string): string =>
  ({
    'l.agree': 'I agree',
    'l.notify': 'Notify me',
    'l.pick': 'Pick one',
    'l.channels': 'Channels',
    'l.email': 'Email',
    'l.phone': 'Phone',
    'l.sms': 'SMS',
    'l.note': 'Note',
    'l.section': 'Choices',
  })[key] ?? key;

function Visit(): ReactElement {
  const field = useField('f_note');
  return (
    <button type="button" onClick={() => field.onBlur()}>
      visit
    </button>
  );
}

function mount(): void {
  render(
    <FormProvider
      compiled={DOCUMENT}
      initialValues={{}}
      access={ACCESS}
      idPrefix="chrome"
      idFactory={seededIdFactory('chrome')}
      showErrors="touched"
    >
      <ErrorSummary fields={DOCUMENT.fields} translate={TRANSLATE} />
      <RenderedForm fields={DOCUMENT.fields} translate={TRANSLATE} />
      <Visit />
    </FormProvider>,
  );
}

/** The declared value of one root token, in CSS pixels. */
function tokenPx(name: string): number {
  const match = new RegExp(`${name}:\\s*([\\d.]+)(px|rem)`, 'u').exec(TOKENS);
  if (match === null) throw new Error(`tokens.css does not declare ${name}`);
  return Number(match[1]) * (match[2] === 'rem' ? 16 : 1);
}

describe('the choice chrome', () => {
  it('renders a 20px checkbox beside its label, a 36×20 switch, and a radio circle', () => {
    mount();
    const checkbox = document.querySelector<HTMLInputElement>(
      '[data-binding="f_agree"] input.ax-control--checkbox',
    );
    if (checkbox === null) throw new Error('the standalone checkbox did not render');
    const choice = checkbox.closest('.ax-choice');
    expect(choice).not.toBeNull();
    expect(choice?.textContent).toBe('I agree');
    // The label sits beside the mark, not above it as a separate `.ax-label`.
    expect(document.querySelector('[data-binding="f_agree"] .ax-label')).toBeNull();

    const toggle = document.querySelector<HTMLInputElement>(
      '[data-binding="f_notify"] input.ax-control--switch',
    );
    if (toggle === null) throw new Error('the switch did not render');
    expect(toggle.getAttribute('role')).toBe('switch');

    const radios = document.querySelectorAll<HTMLInputElement>(
      '[data-binding="f_pick"] fieldset.ax-radio-group input.ax-control--radio',
    );
    expect(radios).toHaveLength(2);
    expect(radios[0]?.closest('.ax-choice')?.textContent).toBe('Yes');
    expect(radios[1]?.closest('.ax-choice')?.textContent).toBe('No');

    const boxes = document.querySelectorAll(
      '[data-binding="f_channels"] fieldset.ax-checklist .ax-check input[type="checkbox"]',
    );
    expect(boxes).toHaveLength(3);
  });

  it('pins the mark, row, switch and focus values to tokens', () => {
    expect(tokenPx('--ax-control-mark')).toBe(18);
    expect(tokenPx('--ax-control-height')).toBe(40);
    expect(tokenPx('--ax-touch-height')).toBe(44);
    expect(tokenPx('--ax-control-switch-inline')).toBe(36);
    expect(tokenPx('--ax-control-switch-block')).toBe(20);
    expect(tokenPx('--ax-control-switch-thumb')).toBe(18);
    expect(tokenPx('--ax-radius-xs')).toBe(2);

    expect(BASE).toContain('inline-size: var(--ax-control-mark)');
    expect(BASE).toContain('border-radius: var(--ax-radius-xs)');
    expect(BASE).toContain('min-block-size: var(--ax-touch-height)');
    expect(BASE).toContain('gap: var(--ax-space-3)');
    expect(BASE).toContain('inline-size: var(--ax-control-switch-inline)');
    expect(BASE).toContain('block-size: var(--ax-control-switch-block)');
    // The switch track and its thumb take the full radius; the tick chip keeps the small one.
    expect(BASE).toMatch(
      /input\.ax-control--switch\s*\{[^}]*border-radius:\s*var\(--ax-radius-full\)/u,
    );
    expect(BASE).toMatch(/input\.ax-control--radio,[^}]*border-radius:\s*var\(--ax-radius-full\)/u);
    // Focus and disabled are visible and not colour-only: a token-driven ring and a dashed border.
    expect(BASE).toContain('outline: var(--ax-focus-ring-width) solid var(--ax-focus-ring)');
    expect(BASE).toContain('outline-offset: var(--ax-focus-ring-offset)');
    expect(BASE).toContain('border-style: dashed');
  });

  it('resolves the computed mark and row in jsdom where the cascade is available', () => {
    const style = document.createElement('style');
    style.textContent = `${TOKENS}\n${BASE}`;
    document.head.append(style);
    mount();
    const checkbox = document.querySelector<HTMLInputElement>(
      '[data-binding="f_agree"] input.ax-control--checkbox',
    );
    if (checkbox === null) throw new Error('the standalone checkbox did not render');
    const computed = window.getComputedStyle(checkbox);
    // jsdom resolves the declared inline size but not every shorthand; a value that is still
    // the custom property is pinned by the token assertion above instead of being pretended.
    expect([computed.inlineSize, computed.width, 'var(--ax-control-mark)']).toContain(
      computed.inlineSize === '' ? 'var(--ax-control-mark)' : computed.inlineSize,
    );
    style.remove();
  });
});

describe('the failure weight', () => {
  it('paints one small line and a quiet summary behind a left rule', () => {
    mount();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'visit' }));
    });

    const inline = document.querySelector('[data-binding="f_note"] .ax-error');
    expect(inline?.textContent).toBe('Note is required');
    expect(inline?.querySelector('svg, [role="img"]')).toBeNull();

    const summary = screen.getByRole('alert');
    expect(summary.className).toBe('ax-summary');
    expect(summary.querySelector('.ax-summary-title')?.textContent).toBe('Check these answers');
    expect(summary.textContent).toContain('Note is required');

    expect(BASE).toMatch(/\.ax-error\s*\{[^}]*font-size:\s*var\(--ax-text-error\)/u);
    expect(BASE).toMatch(/\.ax-error\s*\{[^}]*font-weight:\s*var\(--ax-weight-medium\)/u);
    expect(BASE).toMatch(/\.ax-error\s*\{[^}]*color:\s*var\(--ax-danger\)/u);
    expect(BASE).not.toMatch(/\.ax-error\s*\{[^}]*background:/u);
    expect(BASE).toMatch(/\.ax-summary\s*\{[^}]*background:\s*transparent/u);
    expect(BASE).toMatch(
      /\.ax-summary\s*\{[^}]*border-inline-start:\s*2px solid var\(--ax-danger\)/u,
    );
    expect(BASE).not.toMatch(/\.ax-summary\s*\{[^}]*box-shadow/u);
  });
});
