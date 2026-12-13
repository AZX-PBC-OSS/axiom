import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { useEffect } from 'react';
import { AccessibilityInfo, Platform, Text, TextInput, View } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  FormProvider,
  renderErrorSummary,
  seededIdFactory,
  useForm,
  useFormatMessage,
} from '@azx-pbc/axiom-react';
import type { FormHandle, RenderErrorInput, TimeslotClockProjector } from '@azx-pbc/axiom-react';
import type { CompiledSchema, FieldAccess, TimeslotValue } from '@azx-pbc/axiom-runtime';
import {
  ControlComponentsContext,
  ErrorSummary,
  FormFocusProvider,
  HostActionsContext,
  LayoutComponentsContext,
  LocaleContext,
  NativeConfigurator,
  RenderedForm,
  hostCopy,
  toNativeProps,
  useConfirmationStage,
  useFocusBinding,
  useIssueList,
} from '@azx-pbc/axiom-native';
import type { ControlComponentProps, IssueList, LayoutSlotProps } from '@azx-pbc/axiom-native';

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function compileDocument(document: Readonly<Record<string, unknown>>): CompiledSchema {
  const result = compile(JSON.stringify(document));
  if (!result.ok) {
    throw new Error(`compile failed: ${JSON.stringify(result.diagnostics)}`);
  }
  return result.schema;
}

describe('withheldMessage fallback across controls, ErrorSummary, option availability, and NativeConfigurator', () => {
  const WITHHELD_SCHEMA = compileDocument({
    schemaId: 's_withheld_native',
    schemaVersion: 1,
    exprVersion: 1,
    primaryScreenId: 'r_screen_secret',
    locales: ['en', 'es'],
    defaultLocale: 'en',
    fields: [
      {
        fieldId: 'f_secret',
        primitive: 'string',
        control: 'password',
        labelKey: 'l.secret',
      },
      {
        fieldId: 'f_confirm',
        primitive: 'string',
        control: 'text',
        labelKey: 'l.confirm',
      },
      {
        fieldId: 'f_extra',
        primitive: 'integer',
        control: 'integer',
        labelKey: 'l.extra',
      },
      {
        fieldId: 'f_tier',
        primitive: 'string',
        control: 'radio',
        labelKey: 'l.tier',
        options: [
          { code: 'std', labelKey: 'o.std' },
          {
            code: 'vip',
            labelKey: 'o.vip',
            availableWhen: 'f_secret == "VIP"',
            unavailableMessageKey: 'm.vip_unavailable',
            unavailableParams: { code: 'f_secret' },
            suggests: [
              {
                labelKey: 'o.std',
                operations: [{ kind: 'value', ref: { fieldId: 'f_tier' }, value: '"std"' }],
              },
            ],
          },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_match_secret',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_confirm',
        severity: 'block',
        evaluateOn: 'client',
        expr: 'f_confirm == null || f_secret == null || f_confirm == f_secret',
        messageKey: 'm.secret_mismatch',
        params: { secret: 'f_secret' },
      },
      {
        ruleId: 'r_unknown_secret',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_extra',
        severity: 'block',
        evaluateOn: 'client',
        expr: 'f_extra > 0',
        messageKey: 'm.unknown_secret',
        params: { secret: 'f_secret' },
      },
      {
        ruleId: 'r_screen_secret',
        kind: 'screen',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        expr: 'f_confirm == null || f_secret == null || f_confirm == f_secret',
        messageKey: 'm.screen_secret',
        params: { secret: 'f_secret' },
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [
          { kind: 'field', fieldId: 'f_secret', colSpan: 1 },
          { kind: 'field', fieldId: 'f_confirm', colSpan: 1 },
          { kind: 'field', fieldId: 'f_extra', colSpan: 1 },
          { kind: 'field', fieldId: 'f_tier', colSpan: 1 },
        ],
      },
    ],
    messages: {
      'l.section': { en: 'Access', es: 'Acceso' },
      'l.secret': { en: 'Secret', es: 'Secreto' },
      'l.confirm': { en: 'Confirm', es: 'Confirmar' },
      'l.extra': { en: 'Extra', es: 'Extra' },
      'l.tier': { en: 'Tier', es: 'Nivel' },
      'o.std': { en: 'Standard', es: 'Estándar' },
      'o.vip': { en: 'VIP', es: 'VIP' },
      'm.secret_mismatch': {
        en: 'Confirm must match {secret}.',
        es: 'Confirmar debe coincidir con {secret}.',
      },
      'm.vip_unavailable': {
        en: 'VIP is unavailable for {code}.',
        es: 'VIP no está disponible para {code}.',
      },
      'm.unknown_secret': {
        en: 'Extra check references {secret}.',
        es: 'La comprobación extra referencia {secret}.',
      },
      'm.screen_secret': {
        en: 'Screen held on {secret}.',
        es: 'Revisión detenida por {secret}.',
      },
    },
  });

  function WithheldHarness({
    locale = 'en',
    onMissingArgument,
    showConfigurator = false,
  }: {
    readonly locale?: string;
    readonly onMissingArgument?: (details: {
      readonly key: string;
      readonly argumentName: string;
      readonly locale: string;
      readonly paramsWithheld: boolean;
    }) => string | undefined;
    readonly showConfigurator?: boolean;
  }): ReactElement {
    const stage = useConfirmationStage();
    return (
      <LocaleContext.Provider value={locale}>
        <FormProvider
          compiled={WITHHELD_SCHEMA}
          initialValues={{}}
          access={[
            { fieldId: 'f_secret', access: 'write_only' },
            { fieldId: 'f_confirm', access: 'read_write' },
            { fieldId: 'f_extra', access: 'read_write' },
            { fieldId: 'f_tier', access: 'read_write' },
          ]}
          idPrefix="withheld-native"
          idFactory={seededIdFactory('withheld-native')}
          onMissingArgument={onMissingArgument}
          {...(showConfigurator ? { onWriteProposed: stage.onWriteProposed } : {})}
        >
          <WithheldBody locale={locale} stage={stage} showConfigurator={showConfigurator} />
        </FormProvider>
      </LocaleContext.Provider>
    );
  }

  function WithheldBody({
    locale,
    stage,
    showConfigurator,
  }: {
    readonly locale: string;
    readonly stage: ReturnType<typeof useConfirmationStage>;
    readonly showConfigurator: boolean;
  }): ReactElement {
    const translate = useFormatMessage(locale);
    const form = useForm();
    return (
      <>
        <ErrorSummary translate={translate} />
        <RenderedForm translate={translate} locale={locale} />
        {showConfigurator ? (
          <NativeConfigurator
            stage={stage}
            fields={WITHHELD_SCHEMA.fields}
            locale={locale}
            display={undefined}
          />
        ) : null}
        <Text
          accessibilityRole="button"
          accessibilityLabel="Submit"
          onPress={() => {
            void form.handleSubmit(() => undefined);
          }}
        >
          Submit
        </Text>
      </>
    );
  }

  it('renders localized withheldMessage in control error, ErrorSummary, and UnavailableOption chip without leaking raw key or secret', () => {
    render(<WithheldHarness locale="es" />);

    const secretInput = document.querySelector('[data-testid="control:f_secret:"] input');
    const confirmInput = document.querySelector('[data-testid="control:f_confirm:"] input');
    if (!(secretInput instanceof HTMLInputElement) || !(confirmInput instanceof HTMLInputElement)) {
      throw new Error('expected text inputs');
    }

    fireEvent.change(secretInput, { target: { value: 'TOP-SECRET-99' } });
    fireEvent.change(confirmInput, { target: { value: 'wrong' } });
    fireEvent.blur(confirmInput);

    const expectedWithheld = hostCopy('es').withheldMessage();
    const confirmControl = screen.getByTestId('control:f_confirm:');
    expect(confirmControl.textContent).toContain(expectedWithheld);
    expect(confirmControl.textContent).not.toContain('m.secret_mismatch');
    expect(confirmControl.textContent).not.toContain('TOP-SECRET-99');

    // UnavailableOption with paramsWithheld: true renders withheldMessage instead of raw key.
    const tierControl = screen.getByTestId('control:f_tier:');
    expect(tierControl.textContent).toContain(expectedWithheld);
    expect(tierControl.textContent).not.toContain('m.vip_unavailable');
    expect(tierControl.textContent).not.toContain('TOP-SECRET-99');

    // ErrorSummary renders withheldMessage (and auto-localized Spanish copy).
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(expectedWithheld);
    expect(alert.textContent).not.toContain('m.secret_mismatch');
    expect(alert.textContent).not.toContain('m.screen_secret');
    expect(alert.textContent).not.toContain('TOP-SECRET-99');
  });

  it('preserves host onMissingArgument custom prose when paramsWithheld is true', () => {
    const seenKeys = new Set<string>();
    render(
      <WithheldHarness
        locale="en"
        showConfigurator
        onMissingArgument={(details) => {
          if (details.paramsWithheld) {
            seenKeys.add(details.key);
            return 'Host custom secret notice';
          }
          return undefined;
        }}
      />,
    );

    const secretInput = document.querySelector('[data-testid="control:f_secret:"] input');
    const confirmInput = document.querySelector('[data-testid="control:f_confirm:"] input');
    if (!(secretInput instanceof HTMLInputElement) || !(confirmInput instanceof HTMLInputElement)) {
      throw new Error('expected text inputs');
    }

    fireEvent.change(secretInput, { target: { value: 'ALPHA-1' } });
    fireEvent.change(confirmInput, { target: { value: 'BETA-2' } });
    fireEvent.blur(confirmInput);

    expect(screen.getByTestId('control:f_confirm:').textContent).toContain(
      'Host custom secret notice',
    );
    expect(screen.getByRole('alert').textContent).toContain('Host custom secret notice');
    expect(screen.getByTestId('control:f_tier:').textContent).toContain(
      'Host custom secret notice',
    );
    expect(screen.getByTestId('blocker:screen').textContent).toContain('Host custom secret notice');
    expect(seenKeys.has('m.screen_secret')).toBe(true);
  });

  it('routes NativeConfigurator blockerSentence and pending checks through translateMessage', () => {
    render(<WithheldHarness locale="es" showConfigurator />);

    const secretInput = document.querySelector('[data-testid="control:f_secret:"] input');
    const confirmInput = document.querySelector('[data-testid="control:f_confirm:"] input');
    if (!(secretInput instanceof HTMLInputElement) || !(confirmInput instanceof HTMLInputElement)) {
      throw new Error('expected text inputs');
    }

    fireEvent.change(secretInput, { target: { value: 'HIDDEN-42' } });
    fireEvent.change(confirmInput, { target: { value: 'other' } });

    const configurator = screen.getByTestId('configurator');
    const expectedWithheld = hostCopy('es').withheldMessage();
    expect(configurator.textContent).toContain(expectedWithheld);
    expect(configurator.textContent).not.toContain('m.secret_mismatch');
    expect(configurator.textContent).not.toContain('m.screen_secret');
    expect(screen.getByTestId('blocker:screen').textContent).toContain(expectedWithheld);
    expect(configurator.textContent).not.toContain('HIDDEN-42');

    // Selecting the unavailable VIP option stages a proposal whose PendingChange panel renders
    // both the added blocker and the UNKNOWN check (`m.unknown_secret`) via translateMessage.
    fireEvent.click(screen.getByRole('radio', { name: /VIP/u }));
    const confirmPanel = screen.getByTestId('configurator-confirm');
    expect(confirmPanel.textContent).toContain(expectedWithheld);
    expect(confirmPanel.textContent).not.toContain('m.unknown_secret');
    expect(confirmPanel.textContent).not.toContain('m.vip_unavailable');
    expect(confirmPanel.textContent).not.toContain('HIDDEN-42');
  });
});

describe('TimeslotClockProjector mounted via FormProvider without explicit HostCopyContext', () => {
  const SLOT: TimeslotValue = {
    slotId: 'slot_morning',
    localDate: '2026-09-01',
    start: '2026-09-01T13:00:00.000Z',
    end: '2026-09-01T14:00:00.000Z',
  };

  const TIMESLOT_SCHEMA = compileDocument({
    schemaId: 's_timeslot_projector',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      {
        fieldId: 'f_slot',
        primitive: 'timeslot',
        control: 'timeslot',
        labelKey: 'l.slot',
        optionSource: { kind: 'host', sourceId: 'slots' },
      },
    ],
    rules: [],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_slot', colSpan: 1 }],
      },
    ],
    messages: { 'l.section': { en: 'Schedule' }, 'l.slot': { en: 'Window' } },
  });

  function renderTimeslotForm(projector?: TimeslotClockProjector): void {
    render(
      <FormProvider
        compiled={TIMESLOT_SCHEMA}
        initialValues={{ f_slot: SLOT }}
        access={[{ fieldId: 'f_slot', access: 'read_only' }]}
        idPrefix="timeslot-proj"
        idFactory={seededIdFactory('timeslot-proj')}
        {...(projector === undefined ? {} : { projectTimeslot: projector })}
      >
        <RenderedForm translate={(key) => key} locale="en" />
      </FormProvider>,
    );
  }

  it('paints projected clock and zoneLabel when FormProvider supplies projectTimeslot', () => {
    renderTimeslotForm(() => ({
      localDate: '2026-09-01',
      startMinutes: 540,
      endMinutes: 600,
      zoneLabel: 'EDT',
    }));

    const control = screen.getByTestId('control:f_slot:');
    expect(control.textContent).toContain('1 September 2026, 9:00 AM–10:00 AM EDT');
    expect(control.textContent).not.toContain('UTC');
  });

  it('falls back to explicit UTC when projectTimeslot returns undefined', () => {
    renderTimeslotForm(() => undefined);

    const control = screen.getByTestId('control:f_slot:');
    expect(control.textContent).toContain('1 September 2026, 1:00 PM–2:00 PM UTC');
  });
});

describe('RN-safe default FormErrorBoundary inside RenderedForm', () => {
  const SIMPLE_SCHEMA = compileDocument({
    schemaId: 's_rn_boundary',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en', 'es'],
    defaultLocale: 'en',
    fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' }],
    rules: [],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_note', colSpan: 1 }],
      },
    ],
    messages: {
      'l.section': { en: 'Section', es: 'Sección' },
      'l.note': { en: 'Note', es: 'Nota' },
    },
  });

  function CaptureHandle({ onHandle }: { readonly onHandle: (handle: FormHandle) => void }): null {
    const handle = useForm();
    useEffect(() => {
      onHandle(handle);
    }, [handle, onHandle]);
    return null;
  }

  it('catches render throws inside RenderedForm without a host renderError, using RenderedForm theme and locale', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let handle: FormHandle | undefined;
    let shouldThrow = false;

    const ThrowingText = ({ field }: ControlComponentProps): ReactElement => {
      if (shouldThrow) throw new Error('native control exploded');
      return <Text>{String(field.value ?? '')}</Text>;
    };

    const tree = (): ReactElement => (
      <FormProvider
        compiled={SIMPLE_SCHEMA}
        initialValues={{}}
        access={[{ fieldId: 'f_note', access: 'read_write' }]}
        idPrefix="rn-boundary-default"
        idFactory={seededIdFactory('rn-boundary-default')}
      >
        <CaptureHandle
          onHandle={(next) => {
            handle = next;
          }}
        />
        <RenderedForm
          locale="es"
          theme={{ color: { danger: 'rgb(11, 22, 33)', surface: 'rgb(44, 55, 66)' } }}
          translate={(key) => key}
          components={{ text: ThrowingText }}
        />
      </FormProvider>
    );

    const { rerender } = render(tree());
    act(() => {
      handle?.setValue('f_note', 'saved value');
    });

    shouldThrow = true;
    rerender(tree());

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(hostCopy('es').formRenderError());
    expect(alert.textContent).toContain('native control exploded');
    expect(getComputedStyle(alert).backgroundColor).toBe('rgb(44, 55, 66)');
    expect(handle?.getValues()['f_note']).toBe('saved value');
    expect(errorSpy).toHaveBeenCalled();
  });

  it('rethrows to the host FormProvider renderError when the host supplied one', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    render(
      <FormProvider
        compiled={SIMPLE_SCHEMA}
        initialValues={{}}
        access={[{ fieldId: 'f_note', access: 'read_write' }]}
        idPrefix="rn-boundary-host"
        idFactory={seededIdFactory('rn-boundary-host')}
        renderError={(err) => (
          <View accessibilityRole="alert" testID="host-custom-fallback">
            <Text>{`Host caught: ${err instanceof Error ? err.message : String(err)}`}</Text>
          </View>
        )}
      >
        <RenderedForm
          translate={() => {
            throw new Error('translate crashed');
          }}
        />
      </FormProvider>,
    );

    const hostFallback = screen.getByTestId('host-custom-fallback');
    expect(hostFallback.textContent).toContain('Host caught: translate crashed');
  });
});

describe('ErrorSummary extraItems, useIssueList, useFocusBinding, cross-step reveal, and mount-independent announcements', () => {
  const WIZARD_SCHEMA = compileDocument({
    schemaId: 's_wizard_parity',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      {
        fieldId: 'f_first',
        primitive: 'string',
        control: 'text',
        required: true,
        labelKey: 'l.first',
      },
      {
        fieldId: 'f_second',
        primitive: 'string',
        control: 'text',
        required: true,
        labelKey: 'l.second',
      },
    ],
    rules: [],
    layout: [
      {
        kind: 'wizard',
        children: [
          {
            kind: 'step',
            stepId: 'step_1',
            titleKey: 'l.step1',
            columns: 1,
            children: [{ kind: 'field', fieldId: 'f_first', colSpan: 1 }],
          },
          {
            kind: 'step',
            stepId: 'step_2',
            titleKey: 'l.step2',
            columns: 1,
            children: [{ kind: 'field', fieldId: 'f_second', colSpan: 1 }],
          },
        ],
      },
    ],
    messages: {
      'l.step1': { en: 'Step One' },
      'l.step2': { en: 'Step Two' },
      'l.first': { en: 'First name' },
      'l.second': { en: 'Last name' },
    },
  });

  const LABELS: Readonly<Record<string, string>> = {
    'l.step1': 'Step One',
    'l.step2': 'Step Two',
    'l.first': 'First name',
    'l.second': 'Last name',
  };
  const translate = (key: string): string => LABELS[key] ?? key;

  it('merges extraItems, attaches stepId in useIssueList, and suppresses StepView heading focus on cross-step jump', async () => {
    let latestIssues: IssueList | undefined;
    let focusIssue: ((issue: RenderErrorInput) => boolean) | undefined;

    function Probes({ extraItems }: { readonly extraItems?: readonly RenderErrorInput[] }): null {
      const issues = useIssueList(WIZARD_SCHEMA.fields, translate, extraItems);
      const focus = useFocusBinding(WIZARD_SCHEMA.fields);
      useEffect(() => {
        latestIssues = issues;
        focusIssue = focus;
      });
      return null;
    }

    const extra: readonly RenderErrorInput[] = [
      { fieldId: 'f_second', message: 'Host verified last name mismatch' },
    ];

    render(
      <FormProvider
        compiled={WIZARD_SCHEMA}
        initialValues={{ f_first: 'Ada' }}
        access={[
          { fieldId: 'f_first', access: 'read_write' },
          { fieldId: 'f_second', access: 'read_write' },
        ]}
        idPrefix="wizard-parity"
        idFactory={seededIdFactory('wizard-parity')}
      >
        <FormFocusProvider>
          <Probes extraItems={extra} />
          <ErrorSummary translate={translate} extraItems={extra} />
          <RenderedForm translate={translate} />
        </FormFocusProvider>
      </FormProvider>,
    );

    // Extra item promotes the summary to an assertive alert and carries stepId attribution.
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Host verified last name mismatch');
    expect(latestIssues?.failed).toBe(true);
    expect(latestIssues?.failureCount).toBe(1);
    expect(latestIssues?.count).toBe(2);
    expect(latestIssues?.items.every((item) => item.stepId === 'step_2')).toBe(true);

    // Clicking the cross-step summary shortcut navigates to step_2 and focuses f_second directly
    // (suppressing StepView's unconditional focus on step_2's heading!).
    const shortcut = within(alert).getByRole('button', {
      name: /Host verified last name mismatch/u,
    });
    fireEvent.click(shortcut);

    await waitFor(() => {
      const secondInput = document.querySelector('[data-testid="control:f_second:"] input');
      expect(secondInput).not.toBeNull();
      expect(document.activeElement).toBe(secondInput);
    });
    expect(document.activeElement).not.toBe(screen.getByTestId('step:step_2'));

    // Ordinary step navigation (clicking Step One checkpoint) still moves focus to Step One heading.
    fireEvent.click(screen.getByRole('button', { name: /Step 1 of 2: Step One/u }));
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId('step:step_1'));
    });

    // useFocusBinding returns true for mounted control, true for reachable cross-step jump, false for unknown.
    expect(focusIssue?.({ fieldId: 'f_first', message: 'check' })).toBe(true);
    expect(document.activeElement).toBe(
      document.querySelector('[data-testid="control:f_first:"] input'),
    );
    expect(focusIssue?.({ message: 'form level' })).toBe(false);
    let jumped = false;
    act(() => {
      jumped = focusIssue?.({ fieldId: 'f_second', message: 'check' }) ?? false;
    });
    expect(jumped).toBe(true);
    await waitFor(() => {
      expect(document.activeElement).toBe(
        document.querySelector('[data-testid="control:f_second:"] input'),
      );
    });
  });

  it('tracks verdict announcements mount-independently across ErrorSummary remounts without FormFocusProvider', async () => {
    const originalPlatform = Platform.OS;
    Platform.OS = 'android';
    const announce = vi
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => undefined);

    const SINGLE_SCHEMA = compileDocument({
      schemaId: 's_mount_independent',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_name',
          primitive: 'string',
          control: 'text',
          required: true,
          labelKey: 'l.name',
        },
      ],
      rules: [],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_name', colSpan: 1 }],
        },
      ],
      messages: { 'l.section': { en: 'Section' }, 'l.name': { en: 'Name' } },
    });

    let handle: FormHandle | undefined;

    function Inner({ slot }: { readonly slot: 'top' | 'bottom' }): ReactElement {
      const form = useForm();
      useEffect(() => {
        handle = form;
      }, [form]);
      return (
        <>
          {slot === 'top' ? <ErrorSummary key="top" translate={(k) => k} /> : null}
          <RenderedForm translate={(k) => k} />
          {slot === 'bottom' ? <ErrorSummary key="bottom" translate={(k) => k} /> : null}
        </>
      );
    }

    try {
      const view = render(
        <FormProvider
          compiled={SINGLE_SCHEMA}
          initialValues={{}}
          access={[{ fieldId: 'f_name', access: 'read_write' }]}
          idPrefix="remount-announce"
          idFactory={seededIdFactory('remount-announce')}
        >
          <Inner slot="top" />
        </FormProvider>,
      );

      // First refused submit announces once (first live-region mount -> Android liveRegionChanged=true,
      // wait: let's trigger a second refused submit so Android explicit announce runs, AND verify remount doesn't!).
      await act(async () => {
        await handle?.handleSubmit(() => undefined);
      });
      await act(async () => {
        await handle?.handleSubmit(() => undefined);
      });
      expect(announce).toHaveBeenCalledTimes(1);

      // Unmount and remount ErrorSummary in another slot WITHOUT FormFocusProvider: must NOT re-announce!
      view.rerender(
        <FormProvider
          compiled={SINGLE_SCHEMA}
          initialValues={{}}
          access={[{ fieldId: 'f_name', access: 'read_write' }]}
          idPrefix="remount-announce"
          idFactory={seededIdFactory('remount-announce')}
        >
          <Inner slot="bottom" />
        </FormProvider>,
      );
      expect(announce).toHaveBeenCalledTimes(1);

      // Reset and trigger a fresh refused submit: monotonic verdictSequence claims and announces again.
      act(() => {
        handle?.reset();
      });
      await act(async () => {
        await handle?.handleSubmit(() => undefined);
      });
      await act(async () => {
        await handle?.handleSubmit(() => undefined);
      });
      expect(announce).toHaveBeenCalledTimes(2);
    } finally {
      Platform.OS = originalPlatform;
    }
  });

  it('states the field label once for copy-formatted blockers and prefixes field-scoped rule messages consistently across visible text and accessibilityLabel', () => {
    const CARDINALITY_AND_RULE_SCHEMA = compileDocument({
      schemaId: 's_native_summary_label_parity',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_items',
          primitive: 'array',
          control: 'tags',
          labelKey: 'l.items',
          minItems: 2,
          rowKey: { mode: 'assigned' },
          items: { primitive: 'string' },
        },
        {
          fieldId: 'f_code',
          primitive: 'string',
          control: 'text',
          labelKey: 'l.code',
        },
      ],
      rules: [
        {
          ruleId: 'r_code_prefix',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_code',
          severity: 'block',
          evaluateOn: 'client',
          expr: 'f_code == null || f_code == "OK"',
          messageKey: 'm.code_ok',
        },
      ],
      layout: [
        { kind: 'field', fieldId: 'f_items', colSpan: 1 },
        { kind: 'field', fieldId: 'f_code', colSpan: 1 },
      ],
      messages: {
        'l.items': { en: 'Items' },
        'l.code': { en: 'Code' },
        'm.code_ok': { en: 'must be OK' },
      },
    });
    const labels: Readonly<Record<string, string>> = {
      'l.items': 'Items',
      'l.code': 'Code',
      'm.code_ok': 'must be OK',
    };
    const labelTranslate = (key: string): string => labels[key] ?? key;

    let derivedItems: IssueList['items'] = [];
    function CaptureIssues(): null {
      const list = useIssueList(CARDINALITY_AND_RULE_SCHEMA.fields, labelTranslate);
      useEffect(() => {
        derivedItems = list.items;
      });
      return null;
    }

    render(
      <FormProvider
        compiled={CARDINALITY_AND_RULE_SCHEMA}
        initialValues={{ f_items: ['only-one'], f_code: 'BAD' }}
        access={[
          { fieldId: 'f_items', access: 'read_write' },
          { fieldId: 'f_code', access: 'read_write' },
        ]}
        showErrors="always"
        idPrefix="labelparity"
        idFactory={seededIdFactory('labelparity')}
      >
        <CaptureIssues />
        <ErrorSummary translate={labelTranslate} />
      </FormProvider>,
    );

    const summary = screen.getByRole('alert');
    const copySentence = hostCopy('en').cardinality('Items', 'minItems', 1, 2) ?? '';
    // Host-copy sentences already interpolate the field label — never "Items: Items needs at least 2 entries...".
    expect(summary.textContent).toContain(copySentence);
    expect(summary.textContent).not.toContain('Items: Items');
    // Field-scoped artifact rules still prefix their field label once.
    expect(summary.textContent).toContain('Code: must be OK');

    // `toNativeProps` accessibilityLabel uses the same single-owner formatting as visible text.
    const node = renderErrorSummary({
      errors: derivedItems,
      fields: CARDINALITY_AND_RULE_SCHEMA.fields,
      translate: labelTranslate,
      idPrefix: 'labelparity',
    });
    expect(node).toBeDefined();
    if (node !== undefined) {
      const projected = toNativeProps(node);
      expect(projected.accessibilityLabel).toBe(`Code: must be OK. ${copySentence}`);
      expect(projected.accessibilityLabel).not.toContain('Items: Items');
    }
  });
});

describe('field.maySign gate in SignatureEntry and mergeDefined slot composition', () => {
  const SIG_SCHEMA = compileDocument({
    schemaId: 's_may_sign',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      {
        fieldId: 'f_allow',
        primitive: 'boolean',
        control: 'switch',
        labelKey: 'l.allow',
      },
      {
        fieldId: 'f_sig',
        primitive: 'signature_ref',
        control: 'signature_capture',
        labelKey: 'l.sig',
        covers: ['f_allow'],
      },
    ],
    rules: [
      {
        ruleId: 'r_sig_enabled',
        kind: 'enabled',
        scope: 'field',
        fieldId: 'f_sig',
        evaluateOn: 'client',
        expr: 'f_allow == true',
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [
          { kind: 'field', fieldId: 'f_allow', colSpan: 1 },
          { kind: 'field', fieldId: 'f_sig', colSpan: 1 },
        ],
      },
    ],
    messages: {
      'l.section': { en: 'Sign' },
      'l.allow': { en: 'Allow signing' },
      'l.sig': { en: 'Consent' },
    },
  });

  it('offers the sign button only when field.maySign is true', () => {
    const captureSignature = vi.fn(async () => undefined);
    const mount = (allow: boolean, sigAccess: FieldAccess) =>
      render(
        <HostActionsContext.Provider value={{ captureSignature }}>
          <FormProvider
            compiled={SIG_SCHEMA}
            initialValues={{ f_allow: allow }}
            access={[
              { fieldId: 'f_allow', access: 'read_write' },
              { fieldId: 'f_sig', access: sigAccess },
            ]}
            idPrefix="may-sign"
            idFactory={seededIdFactory('may-sign')}
          >
            <RenderedForm translate={(k) => (k === 'l.sig' ? 'Consent' : k)} />
          </FormProvider>
        </HostActionsContext.Provider>,
      );

    // Enabled + read_write -> maySign === true -> button present.
    const first = mount(true, 'read_write');
    expect(screen.getByRole('button', { name: /Sign Consent/u })).toBeDefined();
    first.unmount();

    // Disabled by enabled rule -> maySign === false -> static text only.
    const second = mount(false, 'read_write');
    expect(screen.queryByRole('button', { name: /Sign Consent/u })).toBeNull();
    second.unmount();

    // Read-only access -> maySign === false -> static text only.
    const third = mount(true, 'read_only');
    expect(screen.queryByRole('button', { name: /Sign Consent/u })).toBeNull();
    third.unmount();
  });

  it('preserves outer ControlComponents and LayoutComponents when inner props pass explicit undefined', () => {
    const SLOT_SCHEMA = compileDocument({
      schemaId: 's_merge_defined',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [{ fieldId: 'f_title', primitive: 'string', control: 'text', labelKey: 'l.title' }],
      rules: [],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_title', colSpan: 1 }],
        },
      ],
      messages: { 'l.section': { en: 'Details' }, 'l.title': { en: 'Title' } },
    });

    function OuterText({ field }: ControlComponentProps): ReactElement {
      return (
        <TextInput
          testID="outer-text-control"
          value={typeof field.value === 'string' ? field.value : ''}
          onChangeText={(next) => field.setValue(next)}
        />
      );
    }

    function OuterSection({ children }: LayoutSlotProps): ReactElement {
      return <View testID="outer-section-slot">{children}</View>;
    }

    render(
      <ControlComponentsContext.Provider value={{ text: OuterText }}>
        <LayoutComponentsContext.Provider value={{ section: OuterSection }}>
          <FormProvider
            compiled={SLOT_SCHEMA}
            initialValues={{}}
            access={[{ fieldId: 'f_title', access: 'read_write' }]}
            idPrefix="merge-defined"
            idFactory={seededIdFactory('merge-defined')}
          >
            <RenderedForm
              translate={(k) => k}
              components={{ text: undefined }}
              layout={{ section: undefined }}
            />
          </FormProvider>
        </LayoutComponentsContext.Provider>
      </ControlComponentsContext.Provider>,
    );

    expect(screen.getByTestId('outer-text-control')).toBeDefined();
    expect(screen.getByTestId('outer-section-slot')).toBeDefined();
  });
});

describe('an authored withheld alternate on a device', () => {
  const ALTERNATE_SCHEMA = compileDocument({
    schemaId: 's_authored_withheld_native',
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
        control: 'radio',
        labelKey: 'l.plan',
        options: [
          { code: 'std', labelKey: 'o.std' },
          {
            code: 'vip',
            labelKey: 'o.vip',
            availableWhen: 'f_secret >= 100',
            unavailableMessageKey: 'm.vip_reason',
            unavailableParams: { threshold: 'f_secret' },
            unavailableWithheldMessageKey: 'm.vip_reason_withheld',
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
        messageKey: 'm.limit',
        params: { limit: 'f_secret' },
        withheldMessageKey: 'm.limit_withheld',
        expr: 'f_amount <= f_secret',
      },
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.gate',
        expr: 'true',
        gate: {
          hard: true,
          items: [
            {
              itemId: 'i_secret',
              messageKey: 'm.item',
              params: { secret: 'f_secret' },
              withheldMessageKey: 'm.item_withheld',
              expr: 'f_amount <= f_secret',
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
        messageKey: 'm.screen',
        params: { secret: 'f_secret' },
        withheldMessageKey: 'm.screen_withheld',
        expr: 'false',
        reasons: [
          {
            code: 'SECRET_HIDDEN',
            messageKey: 'm.reason',
            params: { secret: 'f_secret' },
            withheldMessageKey: 'm.reason_withheld',
            when: 'true',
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
          { kind: 'field', fieldId: 'f_secret', colSpan: 1 },
          { kind: 'field', fieldId: 'f_amount', colSpan: 1 },
          { kind: 'field', fieldId: 'f_plan', colSpan: 1 },
        ],
      },
    ],
    messages: {
      'l.section': { en: 'Order' },
      'l.secret': { en: 'Secret' },
      'l.amount': { en: 'Amount' },
      'l.plan': { en: 'Plan' },
      'o.std': { en: 'Standard' },
      'o.vip': { en: 'VIP' },
      'm.vip_reason': { en: 'VIP needs {threshold}.' },
      'm.vip_reason_withheld': { en: 'VIP needs a value this record does not show.' },
      'm.limit': { en: 'Amount must not exceed {limit}.' },
      'm.limit_withheld': { en: 'The amount exceeds a restricted limit.' },
      'm.gate': { en: 'The gate did not pass.' },
      'm.item': { en: 'Blocked by {secret}.' },
      'm.item_withheld': { en: 'The close-out check is restricted.' },
      'm.screen': { en: 'On hold for {secret}.' },
      'm.screen_withheld': { en: 'The record is on hold for a restricted value.' },
      'm.reason': { en: 'Restricted {secret}.' },
      'm.reason_withheld': { en: 'A restricted value needs review.' },
    },
    primaryGateId: 'r_gate',
    primaryScreenId: 'r_screen',
  });

  function AlternateHarness({
    onMissingArgument,
  }: {
    readonly onMissingArgument: (details: {
      readonly key: string;
      readonly argumentName: string;
      readonly locale: string;
      readonly paramsWithheld: boolean;
    }) => string | undefined;
  }): ReactElement {
    return (
      <LocaleContext.Provider value="en">
        <FormProvider
          compiled={ALTERNATE_SCHEMA}
          initialValues={{ f_amount: 50, f_plan: 'vip' }}
          access={[
            { fieldId: 'f_secret', access: 'write_only' },
            { fieldId: 'f_amount', access: 'read_write' },
            { fieldId: 'f_plan', access: 'read_write' },
          ]}
          idPrefix="alternate-native"
          idFactory={seededIdFactory('alternate-native')}
          showErrors="always"
          onMissingArgument={onMissingArgument}
        >
          <AlternateBody />
        </FormProvider>
      </LocaleContext.Provider>
    );
  }

  function AlternateBody(): ReactElement {
    const translate = useFormatMessage('en');
    return (
      <>
        <ErrorSummary translate={translate} />
        <RenderedForm translate={translate} locale="en" />
      </>
    );
  }

  it('renders each authored sentence ahead of onMissingArgument and hostCopy.withheldMessage', () => {
    const seen: string[] = [];
    render(
      <AlternateHarness
        onMissingArgument={(details) => {
          seen.push(details.key);
          return 'Host custom notice';
        }}
      />,
    );

    const secretInput = document.querySelector('[data-testid="control:f_secret:"] input');
    if (!(secretInput instanceof HTMLInputElement)) throw new Error('expected the secret input');
    fireEvent.change(secretInput, { target: { value: '10' } });
    fireEvent.blur(secretInput);

    const amount = screen.getByTestId('control:f_amount:');
    expect(amount.textContent).toContain('The amount exceeds a restricted limit.');
    expect(amount.textContent).not.toContain('Host custom notice');

    const plan = screen.getByTestId('control:f_plan:');
    expect(plan.textContent).toContain('VIP needs a value this record does not show.');

    const alert = screen.getByRole('alert').textContent ?? '';
    expect(alert).toContain('The close-out check is restricted.');
    expect(alert).toContain('The record is on hold for a restricted value.');
    expect(alert).toContain('A restricted value needs review.');
    expect(alert).not.toContain('Host custom notice');
    expect(alert).not.toContain(hostCopy('en').withheldMessage());
    expect(seen).toEqual([]);
  });
});
