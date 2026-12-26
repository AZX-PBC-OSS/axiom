// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { createRef } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AccessEntry,
  CompiledSchema,
  FormBlocker,
  OptionPage,
  TimeslotValue,
} from '@azx-pbc/axiom-runtime';
import {
  DEFAULT_OPTION_PAGE_SIZE,
  FormProvider,
  InvalidTimeslotClockProjectionError,
  PreviewFormProvider,
  deriveIssueItems,
  fieldDomId,
  fieldStepMap,
  formatTimeslotClockMinutes,
  renderErrorSummary,
  useAsyncOptions,
  useClaimVerdictAnnouncement,
  useField,
  useFieldStepMap,
  useFormState,
  useRevealCoordinator,
  useTimeslotClockProjector,
  useWizard,
  usesTimeslotHour12,
  validateTimeslotClockProjection,
} from '@azx-pbc/axiom-react';
import type {
  AsyncOptionList,
  FieldError,
  FieldProps,
  FormHandle,
  IssueCopy,
  OptionPageSize,
  OptionRequest,
  RenderErrorInput,
  RenderTranslate,
  RevealCoordinator,
  TimeslotClockProjection,
  TimeslotClockProjector,
  Wizard,
} from '@azx-pbc/axiom-react';
import { ADVANCED_ACCESS, ADVANCED_SCHEMA, ADVANCED_VALUES, SLOT } from './advanced-fixture.js';
import { previewSource } from '../../../../test/support/preview-source.js';

afterEach(cleanup);

async function settle(): Promise<void> {
  await act(async () => {
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
  });
}

describe('OptionPageSize, AsyncOptionList.dependsOn, and sticky meta', () => {
  it('resolves provider optionPageSize (number and sourceId map), lets hook override, and stays off DisplayOptions', async () => {
    const requests: OptionRequest[] = [];
    const sources = {
      s_choice: (request: OptionRequest): Promise<OptionPage> => {
        requests.push(request);
        const pageNum = request.cursor === null ? 1 : 2;
        return Promise.resolve({
          items: [{ value: `c-${String(pageNum)}`, labelKey: 'option.a' }],
          nextCursor: pageNum === 1 ? 'p2' : null,
          ...(pageNum === 1 ? { meta: { zone: 'UTC' } } : {}),
        });
      },
      s_slots: (request: OptionRequest): Promise<OptionPage> => {
        requests.push(request);
        return Promise.resolve({
          items: [{ value: SLOT, labelKey: 'option.a' }],
          nextCursor: null,
        });
      },
    };

    let choiceList: AsyncOptionList | undefined;
    let slotList: AsyncOptionList | undefined;
    let unrelatedRenders = 0;

    function Pickers({
      explicitChoiceSize,
    }: {
      readonly explicitChoiceSize?: number;
    }): ReactElement {
      choiceList = useAsyncOptions('f_choice', undefined, explicitChoiceSize);
      slotList = useAsyncOptions('f_slot');
      return <span />;
    }

    function UnrelatedField(): ReactElement {
      unrelatedRenders += 1;
      const field = useField('f_other');
      return <span>{String(field.value ?? '')}</span>;
    }

    const mount = (optionPageSize?: OptionPageSize, explicitChoiceSize?: number) => (
      <FormProvider
        compiled={ADVANCED_SCHEMA}
        initialValues={ADVANCED_VALUES}
        access={ADVANCED_ACCESS}
        optionSources={sources}
        optionPageSize={optionPageSize}
      >
        <Pickers {...(explicitChoiceSize === undefined ? {} : { explicitChoiceSize })} />
        <UnrelatedField />
      </FormProvider>
    );

    const view = render(mount({ s_choice: 12 }));
    await settle();

    expect(requests.find((r) => r.sourceId === 's_choice')?.pageSize).toBe(12);
    expect(requests.find((r) => r.sourceId === 's_slots')?.pageSize).toBe(DEFAULT_OPTION_PAGE_SIZE);

    // `dependsOn` is frozen and keeps referential identity across loadMore() with unchanged basisSignature.
    const depsAfterPage1 = choiceList?.dependsOn;
    expect(depsAfterPage1).toEqual({ f_kind: 'a' });
    expect(Object.isFrozen(depsAfterPage1)).toBe(true);
    expect(choiceList?.meta).toEqual({ zone: 'UTC' });

    act(() => {
      choiceList?.loadMore();
    });
    await settle();
    expect(choiceList?.dependsOn).toBe(depsAfterPage1);
    // Omitted meta on page 2 keeps page 1's meta.
    expect(choiceList?.meta).toEqual({ zone: 'UTC' });

    // Changing provider optionPageSize stays off DisplayOptions -> does not publish field changes.
    const rendersBefore = unrelatedRenders;
    view.rerender(mount(25));
    await settle();
    expect(requests.filter((r) => r.sourceId === 's_slots').at(-1)?.pageSize).toBe(25);
    expect(requests.filter((r) => r.sourceId === 's_choice').at(-1)?.pageSize).toBe(25);
    // Rerender of FormProvider re-rendered its direct child once, without creating a new field snapshot.
    expect(unrelatedRenders).toBe(rendersBefore + 1);

    // Hook/control explicit pageSize overrides provider optionPageSize.
    view.rerender(mount(25, 7));
    await settle();
    expect(requests.filter((r) => r.sourceId === 's_choice').at(-1)?.pageSize).toBe(7);
    expect(slotList?.items).toHaveLength(1);
  });

  it('rejects invalid optionPageSize values at the provider boundary', () => {
    const invalids: readonly OptionPageSize[] = [
      0,
      -5,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      { s_choice: 0 },
      { s_choice: -2 },
    ];
    for (const invalid of invalids) {
      expect(() =>
        render(
          <FormProvider
            compiled={ADVANCED_SCHEMA}
            initialValues={ADVANCED_VALUES}
            access={ADVANCED_ACCESS}
            optionPageSize={invalid}
          >
            <span />
          </FormProvider>,
        ),
      ).toThrow(RangeError);
    }
  });
});

const WIZARD_SCHEMA: CompiledSchema = {
  schemaId: 'react_wizard_step_map_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_first', primitive: 'string', control: 'text', labelKey: 'l.first' },
    {
      fieldId: 'f_group',
      primitive: 'record',
      fields: [{ fieldId: 'f_nested', primitive: 'string', control: 'text', labelKey: 'l.nested' }],
    },
    {
      fieldId: 'f_items',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_item_name' },
      fields: [{ fieldId: 'f_item_name', primitive: 'string', control: 'text' }],
    },
    {
      fieldId: 'f_sig',
      primitive: 'signature_ref',
      control: 'signature_capture',
      labelKey: 'l.sig',
    },
  ],
  rules: [
    {
      ruleId: 'r_sig_enabled',
      kind: 'enabled',
      scope: 'field',
      fieldId: 'f_sig',
      evaluateOn: 'client',
      expr: {
        kind: 'compare',
        op: '!=',
        args: [
          { kind: 'path', path: 'f_first' },
          { kind: 'literal', domain: 'string', value: 'lock-sig' },
        ],
      },
    },
    {
      ruleId: 'r_first_req',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_first',
      severity: 'block',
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
          stepId: 'step_one',
          titleKey: 't.one',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_first', colSpan: 1 },
            { kind: 'field', fieldId: 'f_group', colSpan: 1 },
          ],
        },
        {
          kind: 'step',
          stepId: 'step_two',
          titleKey: 't.two',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_items', colSpan: 1 },
            { kind: 'field', fieldId: 'f_sig', colSpan: 1 },
          ],
        },
      ],
    },
  ],
  messages: {
    'l.first': {
      en: { source: 'First', locale: 'en', nodes: [{ kind: 'content', value: 'First' }] },
    },
    'l.nested': {
      en: { source: 'Nested', locale: 'en', nodes: [{ kind: 'content', value: 'Nested' }] },
    },
    'l.sig': {
      en: { source: 'Signature', locale: 'en', nodes: [{ kind: 'content', value: 'Signature' }] },
    },
    't.one': {
      en: { source: 'Step 1', locale: 'en', nodes: [{ kind: 'content', value: 'Step 1' }] },
    },
    't.two': {
      en: { source: 'Step 2', locale: 'en', nodes: [{ kind: 'content', value: 'Step 2' }] },
    },
  },
};

const WIZARD_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_first', access: 'read_write' },
  { fieldId: 'f_group', access: 'read_write' },
  { fieldId: 'f_nested', access: 'read_write' },
  { fieldId: 'f_items', access: 'read_write' },
  { fieldId: 'f_item_name', access: 'read_write' },
  { fieldId: 'f_sig', access: 'read_write' },
];

describe('fieldStepMap, useFieldStepMap, RenderErrorItem.stepId, and RevealCoordinator', () => {
  it('maps placed fields and nested members in both FormProvider and PreviewFormProvider and forwards stepId in renderErrorSummary', () => {
    let compiledMap: ReadonlyMap<string, string> | undefined;
    let previewMap: ReadonlyMap<string, string> | undefined;

    function StepMapReader({
      onMap,
    }: {
      readonly onMap: (map: ReadonlyMap<string, string>) => void;
    }): ReactElement {
      onMap(useFieldStepMap());
      return <span />;
    }

    const view = render(
      <FormProvider
        compiled={WIZARD_SCHEMA}
        initialValues={{ f_first: 'ok' }}
        access={WIZARD_ACCESS}
      >
        <StepMapReader
          onMap={(m) => {
            compiledMap = m;
          }}
        />
      </FormProvider>,
    );

    expect(compiledMap?.get('f_first')).toBe('step_one');
    expect(compiledMap?.get('f_group')).toBe('step_one');
    expect(compiledMap?.get('f_nested')).toBe('step_one');
    expect(compiledMap?.get('f_items')).toBe('step_two');
    expect(compiledMap?.get('f_item_name')).toBe('step_two');
    expect(compiledMap?.get('f_sig')).toBe('step_two');
    expect(fieldStepMap([], WIZARD_SCHEMA.fields).size).toBe(0);

    view.unmount();

    render(
      <PreviewFormProvider
        preview={previewSource(WIZARD_SCHEMA)}
        initialValues={{ f_first: 'ok' }}
        access={WIZARD_ACCESS}
      >
        <StepMapReader
          onMap={(m) => {
            previewMap = m;
          }}
        />
      </PreviewFormProvider>,
    );
    expect([...(previewMap ?? [])]).toEqual([...(compiledMap ?? [])]);

    // `renderErrorSummary` forwards `stepId` on both field-named and target-only items.
    const summary = renderErrorSummary({
      idPrefix: 'p',
      fields: WIZARD_SCHEMA.fields,
      translate: (key) => key,
      errors: [
        { fieldId: 'f_first', stepId: 'step_one', message: 'Check first' },
        { targetId: 'p-f_sig', stepId: 'step_two', message: 'Signature required' },
      ],
    });
    expect(summary?.items).toEqual([
      {
        fieldId: 'f_first',
        label: 'l.first',
        targetId: 'p-f_first',
        stepId: 'step_one',
        message: 'Check first',
      },
      {
        targetId: 'p-f_sig',
        stepId: 'step_two',
        message: 'Signature required',
      },
    ]);
  });

  it('coordinates cross-step reveals and clears on step mismatch or provider teardown', () => {
    let reveal: RevealCoordinator | undefined;
    let wizard: Wizard | undefined;

    function CoordReader(): ReactElement {
      reveal = useRevealCoordinator();
      wizard = useWizard();
      return <span data-testid="step">{wizard.stepId ?? ''}</span>;
    }

    const view = render(
      <FormProvider
        compiled={WIZARD_SCHEMA}
        initialValues={{ f_first: 'ok' }}
        access={WIZARD_ACCESS}
      >
        <CoordReader />
      </FormProvider>,
    );

    if (reveal === undefined || wizard === undefined) throw new Error('reader did not mount');

    const seq1 = reveal.request('step_two', 'target-a');
    expect(seq1).toBe(1);
    expect(reveal.peek('step_one')).toBeUndefined();
    expect(reveal.peek('step_two')).toEqual({
      sequence: 1,
      stepId: 'step_two',
      targetId: 'target-a',
      phase: 'pending',
    });

    // Moving wizard to matching step keeps the pending reveal intact.
    act(() => {
      wizard?.setStepId('step_two');
    });
    expect(reveal.peek('step_two')?.phase).toBe('pending');

    // `markHandled` transitions phase -> 'handled' without clearing.
    const handled = reveal.markHandled('step_two');
    expect(handled).toEqual({
      sequence: 1,
      stepId: 'step_two',
      targetId: 'target-a',
      phase: 'handled',
    });
    expect(reveal.peek('step_two')?.phase).toBe('handled');

    // `claim` returns once and clears.
    expect(reveal.claim('step_two')).toEqual(handled);
    expect(reveal.claim('step_two')).toBeUndefined();
    expect(reveal.peek('step_two')).toBeUndefined();

    // Stale clear cannot drop a newer request.
    const seq2 = reveal.request('step_two', 'target-b');
    const seq3 = reveal.request('step_two', 'target-c');
    expect(seq3).toBeGreaterThan(seq2);
    reveal.clear(seq2);
    expect(reveal.peek('step_two')?.targetId).toBe('target-c');

    // Moving to a mismatched step via WizardCursor.update automatically clears the entry.
    act(() => {
      wizard?.setStepId('step_one');
    });
    expect(reveal.peek('step_two')).toBeUndefined();

    // Provider unmount clears any pending reveal.
    reveal.request('step_one', 'target-d');
    expect(reveal.peek('step_one')?.targetId).toBe('target-d');
    view.unmount();
    expect(reveal.peek('step_one')).toBeUndefined();
  });
});

describe('TimeslotClockProjector, useClaimVerdictAnnouncement, FieldProps.maySign, and deriveIssueItems', () => {
  it('delivers projectTimeslot through a narrow context off DisplayOptions', () => {
    let outsideProjector: TimeslotClockProjector | undefined = () => undefined;
    function OutsideReader(): ReactElement {
      outsideProjector = useTimeslotClockProjector();
      return <span />;
    }
    const outside = render(<OutsideReader />);
    expect(outsideProjector).toBeUndefined();
    outside.unmount();

    const projectorA: TimeslotClockProjector = (slot: TimeslotValue) => ({
      localDate: slot.localDate,
      startMinutes: 540,
      endMinutes: 600,
      zoneLabel: 'EST',
    });
    const projectorB: TimeslotClockProjector = (slot: TimeslotValue) => ({
      localDate: slot.localDate,
      startMinutes: 600,
      endMinutes: 660,
      zoneLabel: 'UTC',
    });

    let seenProjector: TimeslotClockProjector | undefined;
    let fieldSnapshot: FieldProps | undefined;

    function Readers(): ReactElement {
      seenProjector = useTimeslotClockProjector();
      fieldSnapshot = useField('f_first');
      return <span />;
    }

    const view = render(
      <FormProvider
        compiled={WIZARD_SCHEMA}
        initialValues={{ f_first: 'ok' }}
        access={WIZARD_ACCESS}
        projectTimeslot={projectorA}
      >
        <Readers />
      </FormProvider>,
    );

    expect(seenProjector).toBe(projectorA);
    const snapshotBefore = fieldSnapshot;
    view.rerender(
      <FormProvider
        compiled={WIZARD_SCHEMA}
        initialValues={{ f_first: 'ok' }}
        access={WIZARD_ACCESS}
        projectTimeslot={projectorB}
      >
        <Readers />
      </FormProvider>,
    );
    expect(seenProjector).toBe(projectorB);
    expect(fieldSnapshot).toBe(snapshotBefore);
  });

  it('claims verdict announcements monotonically, survives reset(), and does not publish', async () => {
    const handleRef = createRef<FormHandle>();
    let publishes = 0;
    let claimFn1: ((sequence: number) => boolean) | undefined;
    let claimFn2: ((sequence: number) => boolean) | undefined;
    let latestSequence = 0;

    function Reader(): ReactElement {
      const claim = useClaimVerdictAnnouncement();
      const summary = useFormState();
      claimFn1 ??= claim;
      claimFn2 = claim;
      latestSequence = summary.verdictSequence;
      return <span />;
    }

    render(
      <FormProvider
        compiled={WIZARD_SCHEMA}
        initialValues={{}}
        access={WIZARD_ACCESS}
        handleRef={handleRef}
        onPublish={() => {
          publishes += 1;
        }}
      >
        <Reader />
      </FormProvider>,
    );

    expect(claimFn1).toBeDefined();
    expect(claimFn1?.(0)).toBe(false);
    expect(claimFn1?.(-1)).toBe(false);

    // Trigger a refused submit so verdictSequence advances to 1.
    await act(async () => {
      await handleRef.current?.handleSubmit(() => {});
    });
    expect(latestSequence).toBe(1);
    expect(claimFn1).toBe(claimFn2);

    const publishesBeforeClaim = publishes;
    expect(claimFn1?.(1)).toBe(true);
    expect(claimFn1?.(1)).toBe(false);
    expect(publishes).toBe(publishesBeforeClaim);

    // Survives reset().
    act(() => {
      handleRef.current?.reset({});
    });
    expect(claimFn1?.(1)).toBe(false);

    await act(async () => {
      await handleRef.current?.handleSubmit(() => {});
    });
    expect(latestSequence).toBe(2);
    expect(claimFn1?.(2)).toBe(true);
    expect(claimFn1?.(2)).toBe(false);
  });

  it('derives FieldProps.maySign accurately across primitive, access, visibility, and enabled transitions', () => {
    const handleRef = createRef<FormHandle>();
    let firstField: FieldProps | undefined;
    let sigField: FieldProps | undefined;

    function Reader(): ReactElement {
      firstField = useField('f_first');
      sigField = useField('f_sig');
      return <span />;
    }

    const view = render(
      <FormProvider
        compiled={WIZARD_SCHEMA}
        initialValues={{ f_first: 'ok' }}
        access={WIZARD_ACCESS}
        handleRef={handleRef}
      >
        <Reader />
      </FormProvider>,
    );

    expect(firstField?.maySign).toBe(false);
    expect(sigField?.mayWrite).toBe(false);
    expect(sigField?.maySign).toBe(true);

    // Enabled rule fails -> maySign flips to false (and sameFieldProps replaces snapshot).
    const prevSig = sigField;
    act(() => {
      handleRef.current?.setValue('f_first', 'lock-sig');
    });
    expect(sigField).not.toBe(prevSig);
    expect(sigField?.maySign).toBe(false);

    // Restore enabled, revoke read_write -> read_only => maySign false.
    act(() => {
      handleRef.current?.setValue('f_first', 'ok');
    });
    expect(sigField?.maySign).toBe(true);

    view.rerender(
      <FormProvider
        compiled={WIZARD_SCHEMA}
        initialValues={{ f_first: 'ok' }}
        access={[
          ...WIZARD_ACCESS.filter((e) => e.fieldId !== 'f_sig'),
          { fieldId: 'f_sig', access: 'read_only' },
        ]}
        handleRef={handleRef}
      >
        <Reader />
      </FormProvider>,
    );
    expect(sigField?.maySign).toBe(false);
  });

  it('derives deduplicated issues with stepId attachment, paramsWithheld forwarding, and extraItems merging', () => {
    const withheldCalls: string[] = [];
    const translate: RenderTranslate = (key, _params, options) => {
      if (options?.paramsWithheld === true) withheldCalls.push(key);
      return `tr:${key}${options?.paramsWithheld === true ? ':withheld' : ''}`;
    };

    const copy: IssueCopy = {
      required: (label, rowName) => `req:${label}${rowName === undefined ? '' : `@${rowName}`}`,
      notAnswered: (label, rowName) =>
        `waiting:${label}${rowName === undefined ? '' : `@${rowName}`}`,
      cardinality: (label, bound, count, limit) => `card:${label}:${bound}:${count}/${limit}`,
      mediaConstraint: (label, member, _limit, value) =>
        `media:${label}:${member}:${String(value)}`,
      rowCount: (label, expected, actual) => `rows:${label}:${actual}/${expected}`,
      invalidValue: (label) => `invalid:${label}`,
      unavailableOption: (label) => `unavail:${label}`,
      withheldMessage: () => 'Restricted requirement not met.',
    };

    const stepByField = new Map<string, string>([
      ['f_first', 'step_one'],
      ['f_sig', 'step_two'],
    ]);

    const visibleBlockers: readonly FormBlocker[] = [
      {
        kind: 'rule',
        ruleId: 'r_1',
        fieldId: 'f_first',
        messageKey: 'm.rule',
        paramsWithheld: true,
      },
      {
        kind: 'gate',
        gateId: 'g_1',
        itemId: 'i_1',
        messageKey: 'm.gate',
        paramsWithheld: true,
      },
      {
        kind: 'screen',
        screenId: 'sc_1',
        outcome: 'SCREEN_REFER',
        messageKey: 'm.screen',
        reasons: [{ code: 'C1', messageKey: 'm.reason', paramsWithheld: true }],
      },
      {
        kind: 'unavailableOption',
        fieldId: 'f_sig',
        code: 'opt1',
        messageKey: 'm.unavail',
        paramsWithheld: true,
      },
      {
        kind: 'required',
        fieldId: 'f_first',
        messageKey: 'm.req',
        paramsWithheld: true,
      },
    ];

    const visibleBlockingErrors: readonly FieldError[] = [
      // Duplicate of rule blocker above -> deduplicated!
      {
        kind: 'validate',
        blocking: true,
        severity: 'block',
        status: 'FAIL',
        ruleId: 'r_1',
        messageKey: 'm.rule',
        paramsWithheld: true,
      },
      // Duplicate of gate blocker above -> deduplicated!
      {
        kind: 'gate',
        blocking: true,
        gateId: 'g_1',
        itemId: 'i_1',
        messageKey: 'm.gate',
        paramsWithheld: true,
      },
      // Non-duplicated error -> preserved with paramsWithheld!
      {
        kind: 'validate',
        blocking: true,
        severity: 'block',
        status: 'FAIL',
        ruleId: 'r_extra',
        messageKey: 'm.extra',
        paramsWithheld: true,
      },
    ];

    const unansweredBlockers: readonly FormBlocker[] = [
      { kind: 'required', fieldId: 'f_sig' },
      { kind: 'invalidOption', fieldId: 'f_first', value: 'bad' },
    ];

    const derived = deriveIssueItems({
      summary: { visibleBlockers, unansweredBlockers, visibleBlockingErrors },
      fields: WIZARD_SCHEMA.fields,
      translate,
      copy,
      idPrefix: 'form',
      stepByField,
      extraItems: [
        { fieldId: 'f_sig', targetId: 'form-f_sig', message: 'Signature stale' },
        {
          fieldId: 'f_sig',
          targetId: 'form-f_sig',
          stepId: 'custom_step',
          message: 'Explicit step kept',
        },
      ],
    });

    expect(derived.failed).toBe(true);
    expect(derived.count).toBe(derived.items.length);
    // All withheld keys forwarded `{ paramsWithheld: true }`.
    expect(withheldCalls).toEqual([
      'm.rule',
      'm.gate',
      'm.reason',
      'm.unavail',
      'm.req',
      'm.extra',
    ]);
    // Rule and gate duplicates were suppressed (only one `tr:m.rule:withheld` and one `tr:m.gate:withheld`).
    expect(derived.items.filter((i) => i.message === 'tr:m.rule:withheld')).toHaveLength(1);
    expect(derived.items.filter((i) => i.message === 'tr:m.gate:withheld')).toHaveLength(1);
    // Unanswered invalidOption promoted to decided failure with stepId.
    expect(derived.items).toContainEqual({
      targetId: 'form-f_first',
      stepId: 'step_one',
      message: 'invalid:tr:l.first',
    });
    // Unanswered required placed as waiting question with stepId.
    expect(derived.items).toContainEqual({
      targetId: 'form-f_sig',
      stepId: 'step_two',
      message: 'waiting:tr:l.sig',
    });
    // Extra items merged with derived stepId when omitted, and preserved when explicitly set.
    expect(derived.items.at(-2)).toEqual({
      fieldId: 'f_sig',
      targetId: 'form-f_sig',
      stepId: 'step_two',
      message: 'Signature stale',
    });
    expect(derived.items.at(-1)).toEqual({
      fieldId: 'f_sig',
      targetId: 'form-f_sig',
      stepId: 'custom_step',
      message: 'Explicit step kept',
    });
    // Field-scoped rule blocker keeps `fieldId` for label prefixing; copy-formatted items never emit `fieldId`.
    const ruleItem = derived.items.find((i) => i.message === 'tr:m.rule:withheld');
    expect(ruleItem?.fieldId).toBe('f_first');
    const invalidItem = derived.items.find((i) => i.message === 'invalid:tr:l.first');
    expect(invalidItem?.fieldId).toBeUndefined();
    const waitingItem = derived.items.find((i) => i.message === 'waiting:tr:l.sig');
    expect(waitingItem?.fieldId).toBeUndefined();
  });

  it('applies copy.withheldMessage() in deriveIssueItems when translate returns raw key and keeps host overrides first', () => {
    const copy: IssueCopy = {
      required: (label) => `${label} is required`,
      cardinality: (label, bound, count, limit) => `${label}:${bound}:${count}/${limit}`,
      mediaConstraint: (label, member) => `${label}:${member}`,
      rowCount: (label, expected, actual) => `${label}:${actual}/${expected}`,
      invalidValue: (label) => `${label} is invalid`,
      unavailableOption: (label) => `${label} is unavailable`,
      withheldMessage: () => 'Restricted entry.',
    };

    const translate: RenderTranslate = (key, _params, options) => {
      if (key === 'm.host_override' && options?.paramsWithheld === true) {
        return 'Host custom withheld sentence.';
      }
      if (key === 'm.static') return 'Static message without missing param.';
      // Simulates default formatter returning raw key when no onMissingArgument handler answered.
      return key;
    };

    const derived = deriveIssueItems({
      summary: {
        visibleBlockers: [
          {
            kind: 'rule',
            ruleId: 'r_raw',
            fieldId: 'f_first',
            messageKey: 'm.raw_withheld',
            paramsWithheld: true,
          },
          {
            kind: 'rule',
            ruleId: 'r_host',
            fieldId: 'f_first',
            messageKey: 'm.host_override',
            paramsWithheld: true,
          },
          {
            kind: 'gate',
            gateId: 'g_static',
            itemId: 'i_1',
            messageKey: 'm.static',
            paramsWithheld: true,
          },
          {
            kind: 'cardinality',
            fieldId: 'f_items',
            bound: 'minItems',
            count: 1,
            limit: 2,
          },
        ],
        unansweredBlockers: [],
        visibleBlockingErrors: [],
      },
      fields: WIZARD_SCHEMA.fields,
      translate,
      copy,
      idPrefix: 'form',
      stepByField: new Map([
        ['f_first', 'step_one'],
        ['f_items', 'step_two'],
      ]),
    });

    expect(derived.items).toEqual([
      {
        fieldId: 'f_first',
        targetId: 'form-f_first',
        stepId: 'step_one',
        message: 'Restricted entry.',
      },
      {
        fieldId: 'f_first',
        targetId: 'form-f_first',
        stepId: 'step_one',
        message: 'Host custom withheld sentence.',
      },
      {
        message: 'Static message without missing param.',
      },
      {
        targetId: 'form-f_items',
        stepId: 'step_two',
        message: 'f_items:minItems:1/2',
      },
    ]);
  });

  it('defaults targetId for fieldId-only extraItems with and without a step map without mutating caller inputs', () => {
    const copy: IssueCopy = {
      required: (label) => `${label} is required`,
      cardinality: (label, bound, count, limit) => `${label}:${bound}:${count}/${limit}`,
      mediaConstraint: (label, member) => `${label}:${member}`,
      rowCount: (label, expected, actual) => `${label}:${actual}/${expected}`,
      invalidValue: (label) => `${label} is invalid`,
      unavailableOption: (label) => `${label} is unavailable`,
      withheldMessage: () => 'Restricted entry.',
    };
    const translate: RenderTranslate = (key) => key;
    const emptySummary = {
      visibleBlockers: [],
      unansweredBlockers: [],
      visibleBlockingErrors: [],
    };

    const fieldOnly: RenderErrorInput = Object.freeze({
      fieldId: 'f_first',
      message: 'Field-only host issue',
    });
    const explicitTarget: RenderErrorInput = Object.freeze({
      fieldId: 'f_first',
      targetId: 'custom-target',
      message: 'Explicit target kept',
    });
    const emptyTarget: RenderErrorInput = Object.freeze({
      fieldId: 'f_first',
      targetId: '',
      message: 'Empty target kept',
    });
    const explicitBoth: RenderErrorInput = Object.freeze({
      fieldId: 'f_first',
      targetId: 'custom-both',
      stepId: 'custom_step',
      message: 'Explicit target and step kept',
    });
    const recordLevel: RenderErrorInput = Object.freeze({
      message: 'Record-level host issue',
    });
    const recordLevelTarget: RenderErrorInput = Object.freeze({
      targetId: 'summary-anchor',
      message: 'Record-level targeted host issue',
    });
    const extras: readonly RenderErrorInput[] = Object.freeze([
      fieldOnly,
      explicitTarget,
      emptyTarget,
      explicitBoth,
      recordLevel,
      recordLevelTarget,
    ]);

    const withoutStepMap = deriveIssueItems({
      summary: emptySummary,
      fields: WIZARD_SCHEMA.fields,
      translate,
      copy,
      idPrefix: 'form',
      extraItems: extras,
    });

    expect(withoutStepMap.items).toEqual([
      {
        fieldId: 'f_first',
        targetId: fieldDomId('form', 'f_first'),
        message: 'Field-only host issue',
      },
      explicitTarget,
      emptyTarget,
      explicitBoth,
      recordLevel,
      recordLevelTarget,
    ]);
    // Unchanged items retain reference identity; record-level items never gain a `targetId`
    // and keep one supplied explicitly.
    expect(withoutStepMap.items[1]).toBe(explicitTarget);
    expect(withoutStepMap.items[2]).toBe(emptyTarget);
    expect(withoutStepMap.items[3]).toBe(explicitBoth);
    expect(withoutStepMap.items[4]).toBe(recordLevel);
    expect(withoutStepMap.items[5]).toBe(recordLevelTarget);
    expect('targetId' in (withoutStepMap.items[4] ?? {})).toBe(false);
    expect(withoutStepMap.items[5]?.targetId).toBe('summary-anchor');
    expect('stepId' in (withoutStepMap.items[0] ?? {})).toBe(false);

    const withStepMap = deriveIssueItems({
      summary: emptySummary,
      fields: WIZARD_SCHEMA.fields,
      translate,
      copy,
      idPrefix: 'form',
      stepByField: new Map([['f_first', 'step_one']]),
      extraItems: extras,
    });

    expect(withStepMap.items).toEqual([
      {
        fieldId: 'f_first',
        targetId: fieldDomId('form', 'f_first'),
        stepId: 'step_one',
        message: 'Field-only host issue',
      },
      {
        fieldId: 'f_first',
        targetId: 'custom-target',
        stepId: 'step_one',
        message: 'Explicit target kept',
      },
      {
        fieldId: 'f_first',
        targetId: '',
        stepId: 'step_one',
        message: 'Empty target kept',
      },
      explicitBoth,
      recordLevel,
      recordLevelTarget,
    ]);
    expect(withStepMap.items[3]).toBe(explicitBoth);
    expect(withStepMap.items[4]).toBe(recordLevel);
    expect(withStepMap.items[5]).toBe(recordLevelTarget);
    expect('targetId' in (withStepMap.items[4] ?? {})).toBe(false);
    expect(withStepMap.items[5]?.targetId).toBe('summary-anchor');
  });

  it('validates TimeslotClockProjection, normalizes blank zoneLabel, and throws InvalidTimeslotClockProjectionError', () => {
    expect(
      validateTimeslotClockProjection({
        localDate: '2026-07-04',
        startMinutes: 0,
        endMinutes: 1439,
        zoneLabel: '  EDT  ',
      }),
    ).toEqual({
      localDate: '2026-07-04',
      startMinutes: 0,
      endMinutes: 1439,
      zoneLabel: 'EDT',
    });

    expect(
      validateTimeslotClockProjection({
        localDate: '2026-07-04',
        startMinutes: -0,
        endMinutes: 60,
        zoneLabel: '   ',
      }),
    ).toEqual({
      localDate: '2026-07-04',
      startMinutes: 0,
      endMinutes: 60,
      zoneLabel: undefined,
    });

    expect(
      validateTimeslotClockProjection({
        localDate: '2026-07-04',
        startMinutes: 540,
        endMinutes: 600,
      }),
    ).toEqual({
      localDate: '2026-07-04',
      startMinutes: 540,
      endMinutes: 600,
      zoneLabel: undefined,
    });

    const badProjections: readonly unknown[] = [
      null,
      '2026-07-04',
      [],
      { localDate: '2026-02-30', startMinutes: 540, endMinutes: 600 },
      { localDate: 'not-a-date', startMinutes: 540, endMinutes: 600 },
      { localDate: 20260704, startMinutes: 540, endMinutes: 600 },
      { localDate: '2026-07-04', startMinutes: -1, endMinutes: 600 },
      { localDate: '2026-07-04', startMinutes: 1440, endMinutes: 600 },
      { localDate: '2026-07-04', startMinutes: 540.5, endMinutes: 600 },
      { localDate: '2026-07-04', startMinutes: Number.NaN, endMinutes: 600 },
      { localDate: '2026-07-04', startMinutes: 540, endMinutes: 1440 },
      { localDate: '2026-07-04', startMinutes: 540, endMinutes: Number.POSITIVE_INFINITY },
      { localDate: '2026-07-04', startMinutes: 540, endMinutes: 600, zoneLabel: 123 },
      { localDate: '2026-07-04', startMinutes: 540, endMinutes: 600, zoneLabel: null },
    ];

    for (const bad of badProjections) {
      let caught: unknown;
      try {
        validateTimeslotClockProjection(bad as TimeslotClockProjection);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(InvalidTimeslotClockProjectionError);
      expect(caught).toBeInstanceOf(Error);
      if (caught instanceof InvalidTimeslotClockProjectionError) {
        expect(caught.name).toBe('InvalidTimeslotClockProjectionError');
      }
    }
  });

  it('formats timeslot clock minutes across all nine locales with zero Intl, including seconds and milliseconds', () => {
    // 12-hour locales: en (and default / unrecognized tags) + ar, in any tag spelling a host
    // forwards, including mixed case, underscores, and surrounding whitespace.
    for (const tag of [
      'en',
      'en-US',
      undefined,
      'ja-JP',
      'EN_GB',
      ' En ',
      'ar',
      'ar-SA',
      'AR_EG',
      ' AR ',
    ]) {
      expect(usesTimeslotHour12(tag), String(tag)).toBe(true);
    }

    expect(formatTimeslotClockMinutes(0, 'en')).toBe('12:00 AM');
    expect(formatTimeslotClockMinutes(540, 'en-US')).toBe('9:00 AM');
    expect(formatTimeslotClockMinutes(720, undefined)).toBe('12:00 PM');
    expect(formatTimeslotClockMinutes(785, 'ja-JP')).toBe('1:05 PM');
    expect(formatTimeslotClockMinutes(1439, 'EN_GB')).toBe('11:59 PM');

    expect(formatTimeslotClockMinutes(0, 'ar')).toBe('12:00 ص');
    expect(formatTimeslotClockMinutes(540, 'ar-SA')).toBe('9:00 ص');
    expect(formatTimeslotClockMinutes(720, 'AR_EG')).toBe('12:00 م');
    expect(formatTimeslotClockMinutes(1439, 'ar')).toBe('11:59 م');

    // Precision-aware seconds and milliseconds formatting on 12-hour locales.
    expect(formatTimeslotClockMinutes(1260, 'en', 30)).toBe('9:00:30 PM');
    expect(formatTimeslotClockMinutes(1380, 'en', 0, 0)).toBe('11:00:00 PM');
    expect(formatTimeslotClockMinutes(1260, 'en', 30, 250)).toBe('9:00:30.250 PM');
    expect(formatTimeslotClockMinutes(1260, 'en', 0, 5)).toBe('9:00:00.005 PM');
    expect(formatTimeslotClockMinutes(1260, 'en', undefined, 500)).toBe('9:00:00.500 PM');
    expect(formatTimeslotClockMinutes(1260, 'ar', 30, 250)).toBe('9:00:30.250 م');

    // 24-hour locales: es, pt, fr, de, it, ru, zh.
    for (const tag of [
      'es',
      'es-MX',
      ' ES-mx ',
      'pt',
      'pt_BR',
      'fr',
      'FR',
      'de',
      ' De ',
      'it',
      'ru',
      'zh',
      'zh-Hant',
    ]) {
      expect(usesTimeslotHour12(tag), tag).toBe(false);
      expect(formatTimeslotClockMinutes(0, tag)).toBe('00:00');
      expect(formatTimeslotClockMinutes(540, tag)).toBe('09:00');
      expect(formatTimeslotClockMinutes(720, tag)).toBe('12:00');
      expect(formatTimeslotClockMinutes(1439, tag)).toBe('23:59');
      expect(formatTimeslotClockMinutes(1260, tag, 30)).toBe('21:00:30');
      expect(formatTimeslotClockMinutes(1260, tag, 30, 250)).toBe('21:00:30.250');
    }
  });
});
