// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AccessEntry,
  CompiledMessage,
  CompiledSchema,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  translateMessage,
  useField,
  useForm,
  useFormatMessage,
} from '@azx-pbc/axiom-react';
import type { FieldError, FormHandle, MissingMessageArgumentHandler } from '@azx-pbc/axiom-react';
import type { ReactElement } from 'react';
import {
  ErrorSummary,
  FORM_COPY_LOCALES,
  FormCopyContext,
  RenderedForm,
  formCopy,
} from '@azx-pbc/axiom-web';
import { errorTextOf } from '../controls/shared.js';
import { message } from './compiled-message.js';

afterEach(cleanup);

function messageWithArg(prefix: string, argName: string, suffix = '.'): CompiledMessage {
  return {
    source: `${prefix}{${argName}}${suffix}`,
    locale: 'en',
    nodes: [
      { kind: 'content', value: prefix },
      { kind: 'argument', name: argName },
      { kind: 'content', value: suffix },
    ],
  };
}

describe('FormCopy.withheldMessage across all nine shipped locales', () => {
  it('provides a non-empty, non-disclosing sentence in every locale and translates each non-English locale', () => {
    const english = formCopy('en').withheldMessage();
    expect(english.trim().length).toBeGreaterThan(0);
    for (const locale of FORM_COPY_LOCALES) {
      const sentence = formCopy(locale).withheldMessage();
      expect(sentence.trim().length, locale).toBeGreaterThan(0);
      if (locale !== 'en') {
        expect(sentence, locale).not.toBe(english);
      }
    }
  });
});

describe('translateMessage helper', () => {
  const withheldSentence = (): string => 'Restricted requirement not met.';

  it('forwards paramsWithheld and falls back to withheldMessage when translate returns the raw key', () => {
    const spy = vi.fn((key: string) => key);
    const result = translateMessage(spy, 'err.secret_limit', undefined, true, withheldSentence);
    expect(result).toBe('Restricted requirement not met.');
    expect(spy).toHaveBeenCalledWith('err.secret_limit', undefined, { paramsWithheld: true });
  });

  it('lets host onMissingArgument or a static message win over withheldMessage', () => {
    const custom = vi.fn(() => 'Custom host fallback.');
    expect(translateMessage(custom, 'err.secret_limit', undefined, true, withheldSentence)).toBe(
      'Custom host fallback.',
    );

    const staticMessage = vi.fn(() => 'Entry is not allowed.');
    expect(
      translateMessage(staticMessage, 'err.static_rule', undefined, true, withheldSentence),
    ).toBe('Entry is not allowed.');
  });

  it('does not substitute withheldMessage when paramsWithheld is absent', () => {
    const spy = vi.fn((key: string) => key);
    expect(translateMessage(spy, 'undeclared.key', undefined, undefined, withheldSentence)).toBe(
      'undeclared.key',
    );
    expect(spy).toHaveBeenCalledWith('undeclared.key');
  });
});

describe('withheld message rendering in controls, availability choices, and ErrorSummary', () => {
  const SCHEMA: CompiledSchema = {
    schemaId: 'web_withheld_messages',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      { fieldId: 'f_secret', primitive: 'integer', control: 'integer', labelKey: 'l.secret' },
      { fieldId: 'f_amount', primitive: 'integer', control: 'integer', labelKey: 'l.amount' },
      {
        fieldId: 'f_required',
        primitive: 'string',
        control: 'text',
        labelKey: 'l.required',
      },
      {
        fieldId: 'f_plan',
        primitive: 'string',
        control: 'select',
        labelKey: 'l.plan',
        options: [
          { code: 'std', labelKey: 'opt.std' },
          {
            code: 'vip',
            labelKey: 'opt.vip',
            availableWhen: {
              kind: 'compare',
              op: '>=',
              args: [
                { kind: 'path', path: 'f_secret' },
                { kind: 'literal', domain: 'integer', value: 100 },
              ],
            },
            unavailableMessageKey: 'opt.vip.reason',
            unavailableParams: { threshold: { kind: 'path', path: 'f_secret' } },
          },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_limit',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_amount',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.limit',
        params: { limit: { kind: 'path', path: 'f_secret' } },
        expr: {
          kind: 'compare',
          op: '<=',
          args: [
            { kind: 'path', path: 'f_amount' },
            { kind: 'path', path: 'f_secret' },
          ],
        },
      },
      {
        ruleId: 'r_required_withheld',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_required',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'required.withheld',
        params: { threshold: { kind: 'path', path: 'f_secret' } },
        expr: { kind: 'literal', domain: 'boolean', value: true },
      },
      {
        ruleId: 'r_gate_withheld',
        kind: 'gate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'gate.withheld',
        expr: { kind: 'literal', domain: 'boolean', value: true },
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_secret_gate',
              messageKey: 'gate.withheld',
              params: { secret: { kind: 'path', path: 'f_secret' } },
              expr: {
                kind: 'compare',
                op: '<=',
                args: [
                  { kind: 'path', path: 'f_amount' },
                  { kind: 'path', path: 'f_secret' },
                ],
              },
            },
          ],
        },
      },
      {
        ruleId: 'r_screen_withheld',
        kind: 'screen',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'screen.withheld',
        params: { secret: { kind: 'path', path: 'f_secret' } },
        expr: { kind: 'literal', domain: 'boolean', value: false },
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [
          { kind: 'field', fieldId: 'f_amount', colSpan: 1 },
          { kind: 'field', fieldId: 'f_required', colSpan: 1 },
          { kind: 'field', fieldId: 'f_plan', colSpan: 1 },
        ],
      },
    ],
    messages: {
      'l.section': { en: message('Order') },
      'l.secret': { en: message('Secret') },
      'l.amount': { en: message('Amount') },
      'l.required': { en: message('Reason') },
      'l.plan': { en: message('Plan') },
      'opt.std': { en: message('Standard') },
      'opt.vip': { en: message('VIP') },
      'opt.vip.reason': { en: messageWithArg('Requires score of ', 'threshold') },
      'validate.limit': { en: messageWithArg('Must not exceed ', 'limit') },
      'required.withheld': { en: messageWithArg('Required above ', 'threshold') },
      'gate.withheld': { en: messageWithArg('Blocked by limit ', 'secret') },
      'screen.withheld': { en: messageWithArg('Screen held on ', 'secret') },
    },
  };

  const ACCESS: readonly AccessEntry[] = [
    { fieldId: 'f_secret', access: 'write_only' },
    { fieldId: 'f_amount', access: 'read_write' },
    { fieldId: 'f_required', access: 'read_write' },
    { fieldId: 'f_plan', access: 'read_write' },
  ];

  function Harness({
    onHandle,
    locale = 'en',
  }: {
    readonly onHandle: (handle: FormHandle) => void;
    readonly locale?: string;
  }): ReactElement {
    const translate = useFormatMessage(locale);
    onHandle(useForm());
    return (
      <FormCopyContext.Provider value={formCopy(locale)}>
        <ErrorSummary translate={translate} />
        <RenderedForm translate={translate} locale={locale} />
      </FormCopyContext.Provider>
    );
  }

  it('never leaks raw message keys in inline controls, ChoiceList reasons, or ErrorSummary', () => {
    let handle: FormHandle | undefined;
    const initialValues: Readonly<Record<string, WireValue>> = {
      f_amount: 50,
      f_plan: 'vip',
    };
    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={initialValues}
        access={ACCESS}
        showErrors="always"
        idPrefix="wm"
      >
        <Harness
          onHandle={(next) => {
            handle = next;
          }}
        />
      </FormProvider>,
    );
    // Write to the write_only field in-session so its value exists for evaluation while remaining
    // withheld from message parameters (`paramsWithheld: true`).
    act(() => {
      handle?.setValue('f_secret', 10);
    });

    const fallback = formCopy('en').withheldMessage();
    const html = document.body.textContent ?? '';
    expect(html).not.toContain('validate.limit');
    expect(html).not.toContain('required.withheld');
    expect(html).not.toContain('gate.withheld');
    expect(html).not.toContain('screen.withheld');
    expect(html).not.toContain('opt.vip.reason');

    // ChoiceList renders the withheld option reason with `withheldMessage()`.
    const reasonNodes = document.querySelectorAll('[data-option-reason]');
    expect(reasonNodes.length).toBeGreaterThan(0);
    expect(reasonNodes[0]?.textContent).toBe(fallback);

    // Inline error and ErrorSummary both render `withheldMessage()`.
    const summary = screen.getByRole('alert');
    expect(summary.textContent).toContain(fallback);
    const amountError = document.getElementById('wm-f_amount@error');
    expect(amountError?.textContent).toContain(fallback);
    const requiredError = document.getElementById('wm-f_required@error');
    expect(requiredError?.textContent).toContain(fallback);
  });

  it('gives SessionProps.onMissingArgument first crack before falling back to withheldMessage', () => {
    let handle: FormHandle | undefined;
    const seen: Array<{ readonly key: string; readonly paramsWithheld: boolean }> = [];
    const onMissingArgument: MissingMessageArgumentHandler = (details) => {
      seen.push({ key: details.key, paramsWithheld: details.paramsWithheld });
      if (details.key === 'validate.limit' && details.paramsWithheld) {
        return 'Amount exceeds your account limit.';
      }
      // Return undefined for other keys so they fall back to `copy.withheldMessage()`.
      return undefined;
    };

    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{ f_amount: 50, f_plan: 'vip' }}
        access={ACCESS}
        showErrors="always"
        onMissingArgument={onMissingArgument}
        idPrefix="wm-host"
      >
        <Harness
          locale="fr"
          onHandle={(next) => {
            handle = next;
          }}
        />
      </FormProvider>,
    );
    act(() => {
      handle?.setValue('f_secret', 10);
    });

    // `validate.limit` used the host's custom fallback.
    const amountError = document.getElementById('wm-host-f_amount@error');
    expect(amountError?.textContent).toBe('Amount exceeds your account limit.');

    // Declined keys fell back to French `withheldMessage()`, never leaking raw keys.
    const frenchFallback = formCopy('fr').withheldMessage();
    const requiredError = document.getElementById('wm-host-f_required@error');
    expect(requiredError?.textContent).toBe(frenchFallback);
    const optionReason = document.querySelector('[data-option-reason]');
    expect(optionReason?.textContent).toBe(frenchFallback);
    expect(seen.some((entry) => entry.key === 'validate.limit' && entry.paramsWithheld)).toBe(true);
    expect(seen.some((entry) => entry.key === 'opt.vip.reason' && entry.paramsWithheld)).toBe(true);
    expect(seen.some((entry) => entry.key === 'screen.withheld' && entry.paramsWithheld)).toBe(
      true,
    );
    expect(screen.getByRole('alert').textContent).not.toContain('screen.withheld');
  });

  it('forwards screen error params and paramsWithheld through errorTextOf', () => {
    const screenWithheldError: FieldError = {
      kind: 'screen',
      blocking: true,
      screenId: 'r_screen_withheld',
      messageKey: 'screen.withheld',
      paramsWithheld: true,
      outcome: 'SCREEN_FAIL',
      reasons: [],
    };
    const screenResolvedError: FieldError = {
      kind: 'screen',
      blocking: true,
      screenId: 'r_screen_withheld',
      messageKey: 'screen.withheld',
      params: { secret: 42 },
      outcome: 'SCREEN_FAIL',
      reasons: [],
    };

    function ScreenErrorTextView(): ReactElement {
      const field = useField('f_amount');
      const translate = useFormatMessage('en');
      const copy = formCopy('en');
      return (
        <>
          <output data-testid="screen-withheld-text">
            {errorTextOf(screenWithheldError, field, translate, copy)}
          </output>
          <output data-testid="screen-resolved-text">
            {errorTextOf(screenResolvedError, field, translate, copy)}
          </output>
        </>
      );
    }

    render(
      <FormProvider compiled={SCHEMA} initialValues={{ f_amount: 50 }} access={ACCESS}>
        <ScreenErrorTextView />
      </FormProvider>,
    );

    const withheldText = screen.getByTestId('screen-withheld-text').textContent ?? '';
    const resolvedText = screen.getByTestId('screen-resolved-text').textContent ?? '';
    expect(withheldText).toBe(formCopy('en').withheldMessage());
    expect(withheldText).not.toContain('screen.withheld');
    expect(resolvedText).toBe('Screen held on 42.');
  });
});

describe('an authored withheld alternate', () => {
  const SCHEMA: CompiledSchema = {
    schemaId: 'web_authored_withheld_alternate',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      { fieldId: 'f_secret', primitive: 'integer', control: 'integer', labelKey: 'l.secret' },
      { fieldId: 'f_amount', primitive: 'integer', control: 'integer', labelKey: 'l.amount' },
      {
        fieldId: 'f_plan',
        primitive: 'string',
        control: 'select',
        labelKey: 'l.plan',
        options: [
          { code: 'std', labelKey: 'opt.std' },
          {
            code: 'vip',
            labelKey: 'opt.vip',
            availableWhen: {
              kind: 'compare',
              op: '>=',
              args: [
                { kind: 'path', path: 'f_secret' },
                { kind: 'literal', domain: 'integer', value: 100 },
              ],
            },
            unavailableMessageKey: 'opt.vip.reason',
            unavailableParams: { threshold: { kind: 'path', path: 'f_secret' } },
            unavailableWithheldMessageKey: 'opt.vip.reason.withheld',
          },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_limit',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_amount',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.limit',
        withheldMessageKey: 'validate.limit.withheld',
        params: { limit: { kind: 'path', path: 'f_secret' } },
        expr: {
          kind: 'compare',
          op: '<=',
          args: [
            { kind: 'path', path: 'f_amount' },
            { kind: 'path', path: 'f_secret' },
          ],
        },
      },
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'gate.plain',
        expr: { kind: 'literal', domain: 'boolean', value: true },
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_secret',
              messageKey: 'gate.item',
              withheldMessageKey: 'gate.item.withheld',
              params: { secret: { kind: 'path', path: 'f_secret' } },
              expr: {
                kind: 'compare',
                op: '<=',
                args: [
                  { kind: 'path', path: 'f_amount' },
                  { kind: 'path', path: 'f_secret' },
                ],
              },
            },
          ],
        },
      },
      {
        ruleId: 'r_screen',
        kind: 'screen',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'screen.hold',
        withheldMessageKey: 'screen.hold.withheld',
        params: { secret: { kind: 'path', path: 'f_secret' } },
        expr: { kind: 'literal', domain: 'boolean', value: false },
        reasons: [
          {
            code: 'SECRET_HIDDEN',
            messageKey: 'screen.reason',
            withheldMessageKey: 'screen.reason.withheld',
            params: { secret: { kind: 'path', path: 'f_secret' } },
            when: { kind: 'literal', domain: 'boolean', value: true },
          },
        ],
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [
          { kind: 'field', fieldId: 'f_amount', colSpan: 1 },
          { kind: 'field', fieldId: 'f_plan', colSpan: 1 },
        ],
      },
    ],
    messages: {
      'l.section': { en: message('Order') },
      'l.secret': { en: message('Secret') },
      'l.amount': { en: message('Amount') },
      'l.plan': { en: message('Plan') },
      'opt.std': { en: message('Standard') },
      'opt.vip': { en: message('VIP') },
      'opt.vip.reason': { en: messageWithArg('Requires ', 'threshold') },
      'opt.vip.reason.withheld': { en: message('VIP needs a value this record does not show.') },
      'validate.limit': { en: messageWithArg('Must not exceed ', 'limit') },
      'validate.limit.withheld': { en: message('The amount exceeds a restricted limit.') },
      'gate.plain': { en: message('The close-out check did not pass.') },
      'gate.item': { en: messageWithArg('Blocked by ', 'secret') },
      'gate.item.withheld': { en: message('The close-out check is restricted.') },
      'screen.hold': { en: messageWithArg('On hold for ', 'secret') },
      'screen.hold.withheld': { en: message('The record is on hold for a restricted value.') },
      'screen.reason': { en: messageWithArg('Restricted ', 'secret') },
      'screen.reason.withheld': { en: message('A restricted value needs review.') },
    },
  };

  it('renders the authored sentence ahead of onMissingArgument and the generic copy', () => {
    let handle: FormHandle | undefined;
    const seen: string[] = [];
    const onMissingArgument: MissingMessageArgumentHandler = (details) => {
      seen.push(details.key);
      return 'HOST FALLBACK';
    };

    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{ f_amount: 50, f_plan: 'vip' }}
        access={[
          { fieldId: 'f_secret', access: 'write_only' },
          { fieldId: 'f_amount', access: 'read_write' },
          { fieldId: 'f_plan', access: 'read_write' },
        ]}
        showErrors="always"
        onMissingArgument={onMissingArgument}
        idPrefix="alternate"
      >
        <FormCopyContext.Provider value={formCopy('en')}>
          <AuthoredAlternateHarness
            onHandle={(next) => {
              handle = next;
            }}
          />
        </FormCopyContext.Provider>
      </FormProvider>,
    );
    // The write-only value exists for evaluation, so the rule, gate and reason arguments are
    // withheld while the option's condition still decides.
    act(() => {
      handle?.setValue('f_secret', 10);
    });

    const amountError = document.getElementById('alternate-f_amount@error');
    expect(amountError?.textContent).toBe('The amount exceeds a restricted limit.');
    const optionReason = document.querySelector('[data-option-reason]');
    expect(optionReason?.textContent).toBe('VIP needs a value this record does not show.');

    const summary = screen.getByRole('alert').textContent ?? '';
    expect(summary).toContain('The close-out check is restricted.');
    expect(summary).toContain('The record is on hold for a restricted value.');
    expect(summary).toContain('A restricted value needs review.');
    expect(summary).not.toContain('HOST FALLBACK');
    expect(summary).not.toContain(formCopy('en').withheldMessage());
    expect(seen).toEqual([]);
  });
});

function AuthoredAlternateHarness({
  onHandle,
}: {
  readonly onHandle: (handle: FormHandle) => void;
}): ReactElement {
  const translate = useFormatMessage('en');
  onHandle(useForm());
  return (
    <>
      <ErrorSummary translate={translate} />
      <RenderedForm translate={translate} locale="en" />
    </>
  );
}
