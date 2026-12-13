// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AccessEntry,
  CompiledMessage,
  CompiledSchema,
  EngineFieldState,
  FormBlocker,
  FormUndeterminedCheck,
  ScreenReason,
  UnavailableOption,
} from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  deriveIssueItems,
  translateMessage,
  useField,
  useFormState,
  useFormatMessage,
  useLayoutNode,
  useMessage,
  useWarnings,
} from '@azx-pbc/axiom-react';
import type {
  FieldError,
  FieldProps,
  FormSummary,
  FormWarning,
  IssueCopy,
  MissingMessageArgumentDetails,
  MissingMessageArgumentHandler,
  RenderTranslate,
} from '@azx-pbc/axiom-react';
import { bindingErrors } from '../store/errors.js';
import { sameFieldErrors, sameFieldProps, sameScreenReasons } from '../store/derive.js';
import { sameFormSummary } from '../store/form-channel.js';
import { hostMessageFormatter } from '../store/messages.js';
import { sameFormWarnings } from '../store/warnings.js';
import { compiledPresentation } from '../session-source.js';

afterEach(cleanup);

const MSG_WITH_ARG: CompiledMessage = {
  source: 'Value must not exceed {limit}.',
  locale: 'en',
  nodes: [
    { kind: 'content', value: 'Value must not exceed ' },
    { kind: 'argument', name: 'limit' },
    { kind: 'content', value: '.' },
  ],
};

const MSG_WITH_ARG_FR: CompiledMessage = {
  source: 'La valeur ne doit pas dépasser {limit}.',
  locale: 'fr',
  nodes: [
    { kind: 'content', value: 'La valeur ne doit pas dépasser ' },
    { kind: 'argument', name: 'limit' },
    { kind: 'content', value: '.' },
  ],
};

const MSG_CALLOUT: CompiledMessage = {
  source: 'Limit is {limit}.',
  locale: 'en',
  nodes: [
    { kind: 'content', value: 'Limit is ' },
    { kind: 'argument', name: 'limit' },
    { kind: 'content', value: '.' },
  ],
};

const SCHEMA: CompiledSchema = {
  schemaId: 'react_missing_arg_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en', 'fr'],
  defaultLocale: 'en',
  fields: [
    { fieldId: 'f_secret', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
  ],
  rules: [
    {
      ruleId: 'r_amount_limit',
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
          { kind: 'literal', domain: 'integer', value: 10 },
        ],
      },
    },
    {
      ruleId: 'r_amount_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_amount',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.limit',
      params: { limit: { kind: 'path', path: 'f_secret' } },
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
  ],
  layout: [
    {
      kind: 'callout',
      tone: 'info',
      textKey: 'callout.limit',
      params: { limit: { kind: 'path', path: 'f_secret' } },
    },
  ],
  messages: {
    'validate.limit': { en: MSG_WITH_ARG, fr: MSG_WITH_ARG_FR },
    'callout.limit': { en: MSG_CALLOUT, fr: MSG_CALLOUT },
  },
};

describe('missing message argument fallback and precedence', () => {
  it('routes missing arguments through hook handler -> provider handler -> key with details', () => {
    const providerCalls: MissingMessageArgumentDetails[] = [];
    const hookCalls: MissingMessageArgumentDetails[] = [];
    let formatResult = '';
    let withheldResult = '';
    let declinedToProvider = '';
    let declinedToKey = '';
    let useMessageResult = '';
    let layoutText = '';

    const providerHandler: MissingMessageArgumentHandler = (details) => {
      providerCalls.push(details);
      return details.paramsWithheld
        ? `provider-withheld:${details.locale}:${details.argumentName}`
        : undefined;
    };

    const hookHandler: MissingMessageArgumentHandler = (details) => {
      hookCalls.push(details);
      return details.key === 'validate.limit' && !details.paramsWithheld
        ? `hook:${details.locale}:${details.argumentName}`
        : undefined;
    };

    function Reader(): ReactElement {
      const formatWithHook = useFormatMessage('fr-CA', undefined, {
        onMissingArgument: hookHandler,
      });
      const formatProviderOnly = useFormatMessage('en');
      const translate: RenderTranslate = formatProviderOnly;
      formatResult = formatWithHook('validate.limit', {});
      // Hook declines when paramsWithheld is true -> provider handles it.
      declinedToProvider = formatWithHook('validate.limit', {}, { paramsWithheld: true });
      // Provider handles withheld via RenderTranslate signature too.
      withheldResult = translate('validate.limit', {}, { paramsWithheld: true });
      // Provider returns undefined when paramsWithheld is false -> falls back to key.
      declinedToKey = formatProviderOnly('validate.limit', {});
      useMessageResult = useMessage('validate.limit', {}, { paramsWithheld: true });
      layoutText = useLayoutNode('layout[0]').text;
      return <span />;
    }

    const access: readonly AccessEntry[] = [
      { fieldId: 'f_secret', access: 'masked' },
      { fieldId: 'f_amount', access: 'read_write' },
    ];

    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{ f_secret: 50, f_amount: 99 }}
        access={access}
        onMissingArgument={providerHandler}
      >
        <Reader />
      </FormProvider>,
    );

    expect(formatResult).toBe('hook:fr:limit');
    expect(declinedToProvider).toBe('provider-withheld:fr:limit');
    expect(withheldResult).toBe('provider-withheld:en:limit');
    expect(declinedToKey).toBe('validate.limit');
    expect(useMessageResult).toBe('provider-withheld:en:limit');
    // Layout node `messageOf` reads provider handler too (declined to key when paramsWithheld is false).
    expect(layoutText).toBe('callout.limit');
    expect(hookCalls).toEqual([
      { key: 'validate.limit', argumentName: 'limit', locale: 'fr', paramsWithheld: false },
      { key: 'validate.limit', argumentName: 'limit', locale: 'fr', paramsWithheld: true },
    ]);
    expect(
      providerCalls.some(
        (entry) => entry.key === 'callout.limit' && entry.argumentName === 'limit',
      ),
    ).toBe(true);
  });

  it('forwards onMissingArgument and options through hostMessageFormatter and layout messageOf', () => {
    const presentation = compiledPresentation(SCHEMA);
    const seen: MissingMessageArgumentDetails[] = [];
    const format = hostMessageFormatter(presentation, 'fr', undefined, (details) => {
      seen.push(details);
      return `fallback(${details.argumentName},${String(details.paramsWithheld)})`;
    });

    expect(format('validate.limit', {}, { paramsWithheld: true })).toBe('fallback(limit,true)');
    expect(format('undeclared.key', {}, { paramsWithheld: true })).toBe('undeclared.key');
    expect(seen).toEqual([
      { key: 'validate.limit', argumentName: 'limit', locale: 'fr', paramsWithheld: true },
    ]);

    // Also verify layout slice text uses the provider handler when it returns a string.
    let sliceText = '';
    function SliceReader(): ReactElement {
      sliceText = useLayoutNode('layout[0]').text;
      return <span />;
    }
    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{ f_secret: 50, f_amount: 1 }}
        access={[
          { fieldId: 'f_secret', access: 'masked' },
          { fieldId: 'f_amount', access: 'read_write' },
        ]}
        onMissingArgument={({ key, argumentName }) => `layout:${key}:${argumentName}`}
      >
        <SliceReader />
      </FormProvider>,
    );
    expect(sliceText).toBe('layout:callout.limit:limit');
  });

  it('forwards paramsWithheld and omits trailing undefined args cleanly in translateMessage', () => {
    const calls: Array<readonly unknown[]> = [];
    const spy: RenderTranslate = (...args) => {
      calls.push(args);
      return args[0];
    };
    let withheldCount = 0;
    const withheld = (): string => {
      withheldCount += 1;
      return 'Restricted requirement.';
    };

    // No params, not withheld: 1-arg call, raw key returned without invoking withheldMessage.
    expect(translateMessage(spy, 'm.plain', undefined, undefined, withheld)).toBe('m.plain');
    expect(calls.at(-1)).toEqual(['m.plain']);
    expect(withheldCount).toBe(0);

    // Params present, not withheld: 2-arg call without trailing undefined options.
    expect(translateMessage(spy, 'm.with_param', { count: 2 }, undefined, withheld)).toBe(
      'm.with_param',
    );
    expect(calls.at(-1)).toEqual(['m.with_param', { count: 2 }]);
    expect(withheldCount).toBe(0);

    // Withheld and translate returns raw key: forwards `{ paramsWithheld: true }` and falls back.
    expect(translateMessage(spy, 'm.secret', undefined, true, withheld)).toBe(
      'Restricted requirement.',
    );
    expect(calls.at(-1)).toEqual(['m.secret', undefined, { paramsWithheld: true }]);
    expect(withheldCount).toBe(1);

    // Withheld when host onMissingArgument or static text answers: does not call withheldMessage.
    const hostHandled: RenderTranslate = (_key, _params, options) =>
      options?.paramsWithheld === true ? 'Host custom sentence.' : 'unexpected';
    expect(translateMessage(hostHandled, 'm.secret', undefined, true, withheld)).toBe(
      'Host custom sentence.',
    );
    expect(withheldCount).toBe(1);
  });
});

describe('paramsWithheld propagation and equality comparators', () => {
  it('propagates paramsWithheld from runtime onto FieldError via bindingErrors and useField', () => {
    let fieldState: FieldProps | undefined;
    function FieldReader(): ReactElement {
      fieldState = useField('f_amount');
      return <span />;
    }
    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{ f_secret: 50 }}
        access={[
          { fieldId: 'f_secret', access: 'write_only' },
          { fieldId: 'f_amount', access: 'read_write' },
        ]}
      >
        <FieldReader />
      </FormProvider>,
    );

    const requiredError = fieldState?.errors.find((error) => error.kind === 'required');
    expect(requiredError).toBeDefined();
    expect(requiredError?.kind === 'required' ? requiredError.paramsWithheld : undefined).toBe(
      true,
    );

    // Also verify validate RuleFieldError propagation via bindingErrors directly.
    const syntheticEngineState = {
      fieldId: 'f_amount',
      bindingKey: 'f_amount',
      primitive: 'integer',
      visible: true,
      access: 'read_write',
      value: { kind: 'value', value: 99 },
      enabled: true,
      fillable: true,
      systemComputed: false,
      required: true,
      missingRequired: 'missing',
      requiredMessageKey: 'validate.limit',
      requiredParamsWithheld: true,
      computation: { kind: 'none' },
      messages: [
        {
          ruleId: 'r_amount_limit',
          severity: 'block',
          status: 'FAIL',
          messageKey: 'validate.limit',
          paramsWithheld: true,
        },
      ],
    } as unknown as EngineFieldState;

    const derived = bindingErrors(syntheticEngineState);
    const validateErr = derived.errors.find((error) => error.kind === 'validate');
    const reqErr = derived.errors.find((error) => error.kind === 'required');
    expect(validateErr?.kind === 'validate' ? validateErr.paramsWithheld : undefined).toBe(true);
    expect(reqErr?.kind === 'required' ? reqErr.paramsWithheld : undefined).toBe(true);
  });

  it('distinguishes paramsWithheld in every equality comparator', () => {
    const ruleErrBase: FieldError = {
      kind: 'validate',
      blocking: true,
      severity: 'block',
      status: 'FAIL',
      messageKey: 'm.x',
      ruleId: 'r_1',
    };
    expect(sameFieldErrors([ruleErrBase], [{ ...ruleErrBase, paramsWithheld: true }])).toBe(false);

    const reqErrBase: FieldError = {
      kind: 'required',
      blocking: true,
      status: 'FAIL',
      missing: 'missing',
      fieldId: 'f_a',
      messageKey: 'm.req',
    };
    expect(sameFieldErrors([reqErrBase], [{ ...reqErrBase, paramsWithheld: true }])).toBe(false);

    const gateErrBase: FieldError = {
      kind: 'gate',
      blocking: true,
      gateId: 'g_1',
      itemId: 'i_1',
      messageKey: 'm.gate',
    };
    expect(sameFieldErrors([gateErrBase], [{ ...gateErrBase, paramsWithheld: true }])).toBe(false);

    const screenErrBase: FieldError = {
      kind: 'screen',
      blocking: true,
      screenId: 's_1',
      messageKey: 'm.screen',
      outcome: 'SCREEN_FAIL',
      reasons: [],
    };
    expect(sameFieldErrors([screenErrBase], [{ ...screenErrBase, paramsWithheld: true }])).toBe(
      false,
    );
    expect(sameFieldErrors([screenErrBase], [{ ...screenErrBase, params: { limit: 10 } }])).toBe(
      false,
    );

    const screenWarningBase: FormWarning = {
      kind: 'screen',
      screenId: 's_warn',
      severity: 'warn',
      outcome: 'SCREEN_REFER',
      messageKey: 'm.screen',
      reasons: [],
    };
    expect(
      sameFormWarnings([screenWarningBase], [{ ...screenWarningBase, paramsWithheld: true }]),
    ).toBe(false);
    expect(
      sameFormWarnings([screenWarningBase], [{ ...screenWarningBase, params: { limit: 10 } }]),
    ).toBe(false);

    const reasonBase: ScreenReason = { code: 'C1', messageKey: 'm.reason' };
    expect(sameScreenReasons([reasonBase], [{ ...reasonBase, paramsWithheld: true }])).toBe(false);

    const baseSummary: FormSummary = {
      isDirty: false,
      dirtyFields: [],
      touchedFields: [],
      isValid: false,
      isSubmitted: false,
      isSubmitting: false,
      isSubmitSuccessful: false,
      submitCount: 0,
      verdictStated: false,
      verdictSequence: 0,
      errors: [],
      visibleBlockingErrors: [],
      visibleBlockers: [],
      unansweredBlockers: [],
      visibleMissingRequiredFields: [],
      visibleErrorCount: 0,
      hasUnansweredBlockers: false,
      blockers: [],
      missingRequiredFields: [],
      hasDeferredChecks: false,
      undeterminedChecks: [],
      undeterminedComputations: [],
      verdict: 'BLOCKED',
      pendingProposal: undefined,
    };

    const blockerPairs: readonly [FormBlocker, FormBlocker][] = [
      [
        { kind: 'rule', ruleId: 'r_1', messageKey: 'm.1' },
        { kind: 'rule', ruleId: 'r_1', messageKey: 'm.1', paramsWithheld: true },
      ],
      [
        { kind: 'required', fieldId: 'f_1', messageKey: 'm.1' },
        { kind: 'required', fieldId: 'f_1', messageKey: 'm.1', paramsWithheld: true },
      ],
      [
        { kind: 'gate', gateId: 'g_1', itemId: 'i_1', messageKey: 'm.1' },
        { kind: 'gate', gateId: 'g_1', itemId: 'i_1', messageKey: 'm.1', paramsWithheld: true },
      ],
      [
        { kind: 'unavailableOption', fieldId: 'f_1', code: 'c1', messageKey: 'm.1' },
        {
          kind: 'unavailableOption',
          fieldId: 'f_1',
          code: 'c1',
          messageKey: 'm.1',
          paramsWithheld: true,
        },
      ],
      [
        { kind: 'screen', screenId: 's_1', outcome: 'SCREEN_FAIL', messageKey: 'm.1', reasons: [] },
        {
          kind: 'screen',
          screenId: 's_1',
          outcome: 'SCREEN_FAIL',
          messageKey: 'm.1',
          paramsWithheld: true,
          reasons: [],
        },
      ],
      [
        { kind: 'screen', screenId: 's_1', outcome: 'SCREEN_FAIL', messageKey: 'm.1', reasons: [] },
        {
          kind: 'screen',
          screenId: 's_1',
          outcome: 'SCREEN_FAIL',
          messageKey: 'm.1',
          params: { limit: 10 },
          reasons: [],
        },
      ],
    ];
    for (const [left, right] of blockerPairs) {
      expect(
        sameFormSummary(
          { ...baseSummary, blockers: [left] },
          { ...baseSummary, blockers: [right] },
        ),
      ).toBe(false);
    }

    const checkPairs: readonly [FormUndeterminedCheck, FormUndeterminedCheck][] = [
      [
        { kind: 'rule', ruleId: 'r_1', messageKey: 'm.1' },
        { kind: 'rule', ruleId: 'r_1', messageKey: 'm.1', paramsWithheld: true },
      ],
      [
        { kind: 'required', fieldId: 'f_1', messageKey: 'm.1' },
        { kind: 'required', fieldId: 'f_1', messageKey: 'm.1', paramsWithheld: true },
      ],
      [
        { kind: 'screen', screenId: 's_1', messageKey: 'm.1' },
        { kind: 'screen', screenId: 's_1', messageKey: 'm.1', paramsWithheld: true },
      ],
      [
        { kind: 'screen', screenId: 's_1', messageKey: 'm.1' },
        { kind: 'screen', screenId: 's_1', messageKey: 'm.1', params: { limit: 10 } },
      ],
    ];
    for (const [left, right] of checkPairs) {
      expect(
        sameFormSummary(
          { ...baseSummary, undeterminedChecks: [left] },
          { ...baseSummary, undeterminedChecks: [right] },
        ),
      ).toBe(false);
    }

    // `sameFieldProps` distinguishes `paramsWithheld` in `messages` and `unavailableOptions`.
    const baseOption: UnavailableOption = {
      code: 'c1',
      state: 'unavailable',
      messageKey: 'm.unavail',
    };
    let capturedProps: FieldProps | undefined;
    function Capture(): ReactElement {
      capturedProps = useField('f_amount');
      return <span />;
    }
    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{ f_secret: 50, f_amount: 1 }}
        access={[
          { fieldId: 'f_secret', access: 'read_write' },
          { fieldId: 'f_amount', access: 'read_write' },
        ]}
      >
        <Capture />
      </FormProvider>,
    );
    if (capturedProps === undefined) throw new Error('capture never rendered');
    expect(
      sameFieldProps(
        {
          ...capturedProps,
          messages: [{ ruleId: 'r_1', severity: 'block', status: 'FAIL', messageKey: 'm.1' }],
        },
        {
          ...capturedProps,
          messages: [
            {
              ruleId: 'r_1',
              severity: 'block',
              status: 'FAIL',
              messageKey: 'm.1',
              paramsWithheld: true,
            },
          ],
        },
      ),
    ).toBe(false);
    expect(
      sameFieldProps(
        { ...capturedProps, unavailableOptions: [baseOption] },
        { ...capturedProps, unavailableOptions: [{ ...baseOption, paramsWithheld: true }] },
      ),
    ).toBe(false);
  });
});

describe('an authored withheld alternate', () => {
  const ALTERNATE_SCHEMA: CompiledSchema = {
    schemaId: 'react_withheld_alternate',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      { fieldId: 'f_secret', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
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
    ],
    messages: {
      'validate.limit': { en: MSG_WITH_ARG },
      'validate.limit.withheld': {
        en: {
          source: 'Amount exceeds a restricted limit.',
          locale: 'en',
          nodes: [{ kind: 'content', value: 'Amount exceeds a restricted limit.' }],
        },
      },
    },
  };

  it('renders the alternate without consulting onMissingArgument or the generic copy', () => {
    const onMissingArgument = vi.fn(() => 'HOST FALLBACK');
    let rendered = '';

    function Reader(): ReactElement {
      const format = useFormatMessage('en');
      const field = useField('f_amount');
      rendered = field.errors
        .flatMap((error) =>
          error.kind === 'validate' || error.kind === 'deferred'
            ? [
                translateMessage(
                  format,
                  error.messageKey,
                  error.params,
                  error.paramsWithheld,
                  () => 'GENERIC WITHHELD COPY',
                ),
              ]
            : [],
        )
        .join('|');
      return <span />;
    }

    render(
      <FormProvider
        compiled={ALTERNATE_SCHEMA}
        initialValues={{ f_secret: 50, f_amount: 99 }}
        access={[
          { fieldId: 'f_secret', access: 'masked' },
          { fieldId: 'f_amount', access: 'read_write' },
        ]}
        onMissingArgument={onMissingArgument}
      >
        <Reader />
      </FormProvider>,
    );

    expect(rendered).toBe('Amount exceeds a restricted limit.');
    expect(onMissingArgument).not.toHaveBeenCalled();
  });

  it('routes a withheld screen without an alternate through onMissingArgument and falls back to withheldMessage', () => {
    const screenSchema: CompiledSchema = {
      schemaId: 'react_screen_withheld_no_alternate',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_secret', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_flag', primitive: 'string', control: 'text' },
      ],
      rules: [
        {
          ruleId: 'r_screen_block',
          kind: 'screen',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'screen.limit',
          params: { limit: { kind: 'path', path: 'f_secret' } },
          expr: { kind: 'literal', domain: 'boolean', value: false },
        },
        {
          ruleId: 'r_screen_warn',
          kind: 'screen',
          scope: 'record',
          severity: 'warn',
          evaluateOn: 'client',
          messageKey: 'screen.limit',
          params: { limit: { kind: 'path', path: 'f_secret' } },
          expr: { kind: 'literal', domain: 'boolean', value: false },
        },
        {
          ruleId: 'r_screen_unknown',
          kind: 'screen',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'screen.limit',
          params: { limit: { kind: 'path', path: 'f_secret' } },
          expr: {
            kind: 'compare',
            op: '==',
            args: [
              { kind: 'path', path: 'f_flag' },
              { kind: 'literal', domain: 'string', value: 'ok' },
            ],
          },
        },
      ],
      messages: {
        'screen.limit': { en: MSG_WITH_ARG },
      },
    };

    const copy: IssueCopy = {
      required: (label) => `${label} required`,
      cardinality: () => undefined,
      mediaConstraint: (label) => `${label} media`,
      rowCount: (label) => `${label} rows`,
      invalidValue: (label) => `${label} invalid`,
      unavailableOption: (label) => `${label} unavailable`,
      withheldMessage: () => 'Restricted screen notice.',
    };

    const seen: MissingMessageArgumentDetails[] = [];
    let summarySnapshot: FormSummary | undefined;
    let warningsSnapshot: readonly FormWarning[] = [];
    let issueMessages: readonly string[] = [];

    function Reader(): ReactElement {
      const translate = useFormatMessage('en');
      summarySnapshot = useFormState();
      warningsSnapshot = useWarnings();
      issueMessages = deriveIssueItems({
        summary: summarySnapshot,
        fields: screenSchema.fields,
        translate,
        copy,
        idPrefix: 'scr',
      }).items.map((item) => item.message);
      return <span />;
    }

    render(
      <FormProvider
        compiled={screenSchema}
        initialValues={{ f_secret: 50 }}
        access={[
          { fieldId: 'f_secret', access: 'masked' },
          { fieldId: 'f_flag', access: 'read_write' },
        ]}
        showErrors="always"
        onMissingArgument={(details) => {
          seen.push(details);
          return undefined;
        }}
      >
        <Reader />
      </FormProvider>,
    );

    const screenError = summarySnapshot?.errors.find((error) => error.kind === 'screen');
    expect(screenError?.kind === 'screen' ? screenError.paramsWithheld : undefined).toBe(true);
    const screenBlocker = summarySnapshot?.blockers.find((blocker) => blocker.kind === 'screen');
    expect(screenBlocker?.kind === 'screen' ? screenBlocker.paramsWithheld : undefined).toBe(true);
    const screenCheck = summarySnapshot?.undeterminedChecks.find(
      (check) => check.kind === 'screen',
    );
    expect(screenCheck?.kind === 'screen' ? screenCheck.paramsWithheld : undefined).toBe(true);
    const screenWarning = warningsSnapshot.find((warning) => warning.kind === 'screen');
    expect(screenWarning?.kind === 'screen' ? screenWarning.paramsWithheld : undefined).toBe(true);

    expect(seen).toContainEqual({
      key: 'screen.limit',
      argumentName: 'limit',
      locale: 'en',
      paramsWithheld: true,
    });
    expect(issueMessages).toEqual(['Restricted screen notice.']);
  });
});
