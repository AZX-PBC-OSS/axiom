// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useEffect, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  seededIdFactory,
  useField,
  useForm,
  useFormatMessage,
  useRevealCoordinator,
  useWizard,
} from '@azx-pbc/axiom-react';
import type { FormHandle, RenderErrorInput, RevealCoordinator, Wizard } from '@azx-pbc/axiom-react';
import {
  ControlLabel,
  ErrorSummary,
  FormCopyContext,
  HostActionsContext,
  RenderedForm,
  formCopy,
  useIssueList,
  useRevealTarget,
} from '@azx-pbc/axiom-web';
import type {
  ControlComponent,
  ControlComponentProps,
  IssueList,
  LayoutComponents,
  RevealTarget,
} from '@azx-pbc/axiom-web';
import { message, messagesOf } from './compiled-message.js';

afterEach(cleanup);

const WIZARD_SCHEMA: CompiledSchema = {
  schemaId: 'web_wizard_reveal',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    { fieldId: 'f_first', primitive: 'string', control: 'text', labelKey: 'l.first' },
    { fieldId: 'f_second', primitive: 'string', control: 'text', labelKey: 'l.second' },
    { fieldId: 'f_third', primitive: 'string', control: 'text', labelKey: 'l.third' },
    {
      fieldId: 'f_choice',
      primitive: 'string',
      control: 'select',
      labelKey: 'l.choice',
      options: [{ code: 'a', labelKey: 'opt.a' }],
    },
    {
      fieldId: 'f_photo',
      primitive: 'media_ref',
      control: 'media_capture',
      labelKey: 'l.photo',
      maxBytes: 100,
    },
    {
      fieldId: 'f_items',
      primitive: 'array',
      control: 'tags',
      labelKey: 'l.items',
      minItems: 2,
      items: { primitive: 'string' },
    },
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
    {
      ruleId: 'r_third_req',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_third',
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
          titleKey: 's.one',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_first', colSpan: 1 }],
        },
        {
          kind: 'step',
          stepId: 'step_two',
          titleKey: 's.two',
          columns: 1,
          children: [
            {
              kind: 'section',
              titleKey: 'sec.collapsed',
              columns: 1,
              collapsible: true,
              defaultExpanded: false,
              children: [
                { kind: 'field', fieldId: 'f_second', colSpan: 1 },
                { kind: 'field', fieldId: 'f_choice', colSpan: 1 },
                { kind: 'field', fieldId: 'f_photo', colSpan: 1 },
                { kind: 'field', fieldId: 'f_items', colSpan: 1 },
              ],
            },
          ],
        },
        {
          kind: 'step',
          stepId: 'step_three',
          titleKey: 's.three',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_third', colSpan: 1 }],
        },
      ],
    },
  ],
  messages: messagesOf({
    's.one': 'Step One',
    's.two': 'Step Two',
    's.three': 'Step Three',
    'sec.collapsed': 'More details',
    'l.first': 'First name',
    'l.second': 'Second field',
    'l.third': 'Third field',
    'l.choice': 'Choice',
    'l.photo': 'Photo',
    'l.items': 'Items',
    'opt.a': 'Alpha',
  }),
};

const WIZARD_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_first', access: 'read_write' },
  { fieldId: 'f_second', access: 'read_write' },
  { fieldId: 'f_third', access: 'read_write' },
  { fieldId: 'f_choice', access: 'read_write' },
  { fieldId: 'f_photo', access: 'read_write' },
  { fieldId: 'f_items', access: 'read_write' },
];

describe('ControlLabel and ControlComponentProps.label', () => {
  it('renders localized requiredMarker from FormCopyContext and unifies checkbox/switch and custom slots', () => {
    const schema: CompiledSchema = {
      schemaId: 'control_label_fixture',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_custom', primitive: 'string', control: 'text', labelKey: 'l.custom' },
        { fieldId: 'f_agree', primitive: 'boolean', control: 'checkbox', labelKey: 'l.agree' },
        { fieldId: 'f_opt', primitive: 'string', control: 'text', labelKey: 'l.opt' },
      ],
      rules: [
        {
          ruleId: 'r_custom',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_custom',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: true },
        },
        {
          ruleId: 'r_agree',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_agree',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: true },
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.sec',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_custom', colSpan: 1 },
            { kind: 'field', fieldId: 'f_agree', colSpan: 1 },
            { kind: 'field', fieldId: 'f_opt', colSpan: 1 },
          ],
        },
      ],
      messages: messagesOf({
        'l.sec': 'Profile',
        'l.custom': 'Display name',
        'l.agree': 'Accept terms',
        'l.opt': 'Nickname',
      }),
    };

    const receivedLabels: string[] = [];
    function CustomText(props: ControlComponentProps): ReactElement {
      receivedLabels.push(props.label);
      return (
        <div>
          <span data-custom-label={props.field.fieldId}>
            <ControlLabel label={props.label} required={props.required} />
          </span>
          <input
            id={props.controlId}
            value={typeof props.value === 'string' ? props.value : ''}
            onChange={(event) => props.setValue(event.target.value)}
          />
        </div>
      );
    }

    function View(): ReactElement {
      const translate = useFormatMessage('de');
      return (
        <FormCopyContext.Provider value={formCopy('de')}>
          <RenderedForm translate={translate} locale="de" components={{ text: CustomText }} />
        </FormCopyContext.Provider>
      );
    }

    render(
      <FormProvider
        compiled={schema}
        initialValues={{}}
        access={[
          { fieldId: 'f_custom', access: 'read_write' },
          { fieldId: 'f_agree', access: 'read_write' },
          { fieldId: 'f_opt', access: 'read_write' },
        ]}
        idPrefix="cl"
      >
        <View />
      </FormProvider>,
    );

    expect(receivedLabels).toContain('Display name');
    expect(receivedLabels).toContain('Nickname');

    // Required custom label and required checkbox both use German `requiredMarker()` and `.ax-required`.
    const germanMarker = formCopy('de').requiredMarker();
    const customRequired = document.querySelector('[data-custom-label="f_custom"]');
    expect(customRequired?.textContent).toBe(`Display name * ${germanMarker}`);
    expect(customRequired?.querySelector('.ax-required')?.getAttribute('aria-hidden')).toBe('true');

    const checkboxLabel = document.getElementById('cl-f_agree-label');
    expect(checkboxLabel?.textContent).toBe(`Accept terms * ${germanMarker}`);
    expect(checkboxLabel?.querySelector('.ax-required')?.getAttribute('aria-hidden')).toBe('true');

    // Non-required ControlLabel omits the marker cleanly.
    const customOptional = document.querySelector('[data-custom-label="f_opt"]');
    expect(customOptional?.textContent).toBe('Nickname');
    expect(customOptional?.querySelector('.ax-required')).toBeNull();
  });
});

describe('useIssueList stepId attribution and extraItems enrichment', () => {
  it('attaches stepId on required, cardinality, media, invalidOption, and extraItems without DOM-ID parsing', () => {
    let captured: IssueList | undefined;
    const extraItems: readonly RenderErrorInput[] = [
      { fieldId: 'f_third', message: 'Host check failed.' },
    ];

    function Reader(): ReactElement {
      const translate = useFormatMessage('en');
      captured = useIssueList(WIZARD_SCHEMA.fields, translate, extraItems);
      return <span />;
    }

    const initialValues: Readonly<Record<string, WireValue>> = {
      f_first: 'Alice',
      f_choice: 'retired_code',
      f_photo: {
        id: 'm1',
        sha256: 'a'.repeat(64),
        mime: 'image/png',
        byteSize: 250,
        status: 'READY',
        tags: [],
      },
      f_items: ['only-one'],
    };

    render(
      <FormProvider
        compiled={WIZARD_SCHEMA}
        initialValues={initialValues}
        access={WIZARD_ACCESS}
        showErrors="always"
        idPrefix="stepmap"
      >
        <Reader />
      </FormProvider>,
    );

    expect(captured).toBeDefined();
    const byTarget = new Map(captured?.items.map((item) => [item.targetId, item]));
    expect(byTarget.get('stepmap-f_second')?.stepId).toBe('step_two');
    expect(byTarget.get('stepmap-f_choice')?.stepId).toBe('step_two');
    expect(byTarget.get('stepmap-f_photo')?.stepId).toBe('step_two');
    expect(byTarget.get('stepmap-f_items')?.stepId).toBe('step_two');

    const extra = captured?.items.find((item) => item.message === 'Host check failed.');
    expect(extra?.targetId).toBe('stepmap-f_third');
    expect(extra?.stepId).toBe('step_three');
  });

  it('defaults targetId for fieldId-only extraItems on non-wizard forms while leaving record-level items untargeted', () => {
    const schema: CompiledSchema = {
      schemaId: 'web_non_wizard_extra_target',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' }],
      rules: [],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.sec',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_note', colSpan: 1 }],
        },
      ],
      messages: messagesOf({
        'l.sec': 'Details',
        'l.note': 'Note',
      }),
    };

    let captured: IssueList | undefined;
    const extraItems: readonly RenderErrorInput[] = [
      { fieldId: 'f_note', message: 'Host note check failed.' },
      { message: 'Record-level rejection.' },
    ];

    function Reader(): ReactElement {
      const translate = useFormatMessage('en');
      captured = useIssueList(schema.fields, translate, extraItems);
      return <span />;
    }

    render(
      <FormProvider
        compiled={schema}
        initialValues={{ f_note: 'ok' }}
        access={[{ fieldId: 'f_note', access: 'read_write' }]}
        showErrors="touched"
        idPrefix="host"
      >
        <Reader />
      </FormProvider>,
    );

    const fieldExtra = captured?.items.find((item) => item.message === 'Host note check failed.');
    expect(fieldExtra?.targetId).toBe('host-f_note');
    expect(fieldExtra?.stepId).toBeUndefined();

    const recordExtra = captured?.items.find((item) => item.message === 'Record-level rejection.');
    expect(recordExtra).toBeDefined();
    expect(recordExtra?.targetId).toBeUndefined();
    expect('targetId' in (recordExtra ?? {})).toBe(false);
  });

  it('numbers offending entries in a media_ref[] summary with 1-based #N labels', () => {
    const schema: CompiledSchema = {
      schemaId: 'web_media_array_summary_labels',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_photos',
          primitive: 'array',
          control: 'media_capture',
          labelKey: 'l.photos',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'media_ref' },
          maxBytes: 100,
        },
      ],
      rules: [],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.sec',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_photos', colSpan: 1 }],
        },
      ],
      messages: messagesOf({
        'l.sec': 'Evidence',
        'l.photos': 'Photos',
      }),
    };

    let captured: IssueList | undefined;
    function Reader(): ReactElement {
      const translate = useFormatMessage('en');
      captured = useIssueList(schema.fields, translate);
      return <ErrorSummary translate={translate} />;
    }

    const validPhoto = {
      id: 'm1',
      sha256: 'a'.repeat(64),
      mime: 'image/png',
      byteSize: 50,
      status: 'READY',
      tags: [],
    };
    const oversizePhoto = {
      id: 'm2',
      sha256: 'b'.repeat(64),
      mime: 'image/png',
      byteSize: 250,
      status: 'READY',
      tags: [],
    };

    const view = render(
      <FormProvider
        compiled={schema}
        initialValues={{ f_photos: [validPhoto, oversizePhoto] }}
        access={[{ fieldId: 'f_photos', access: 'read_write' }]}
        idFactory={seededIdFactory('media-arr')}
        showErrors="always"
        idPrefix="media-arr"
      >
        <Reader />
      </FormProvider>,
    );

    expect(captured?.items).toHaveLength(1);
    expect(captured?.items[0]?.message).toContain('Photos #2');
    expect(captured?.items[0]?.message).not.toContain('Photos #1');
    view.unmount();

    // When both items violate constraints, each gets its own distinct 1-based label.
    render(
      <FormProvider
        compiled={schema}
        initialValues={{
          f_photos: [{ ...oversizePhoto, id: 'm1' }, oversizePhoto],
        }}
        access={[{ fieldId: 'f_photos', access: 'read_write' }]}
        idFactory={seededIdFactory('media-arr-both')}
        showErrors="always"
        idPrefix="media-arr-both"
      >
        <Reader />
      </FormProvider>,
    );

    expect(captured?.items).toHaveLength(2);
    expect(captured?.items[0]?.message).toContain('Photos #1');
    expect(captured?.items[1]?.message).toContain('Photos #2');
  });
});

describe('useRevealTarget across sibling mount orders, collapsed sections, custom steps, unreachable steps, and teardown', () => {
  it.each([{ order: 'summary-before-form' as const }, { order: 'form-before-summary' as const }])(
    'reveals and focuses a target inside a collapsed section on another wizard step ($order) without StepView title stealing focus',
    ({ order }) => {
      function Page(): ReactElement {
        const translate = useFormatMessage('en');
        const summary = <ErrorSummary translate={translate} />;
        const form = <RenderedForm translate={translate} />;
        return order === 'summary-before-form' ? (
          <>
            {summary}
            {form}
          </>
        ) : (
          <>
            {form}
            {summary}
          </>
        );
      }

      // `f_first` is answered so `step_one` has 0 problems, making `step_two` reachable.
      render(
        <FormProvider
          compiled={WIZARD_SCHEMA}
          initialValues={{ f_first: 'Alice' }}
          access={WIZARD_ACCESS}
          showErrors="always"
          idPrefix={`ord-${order}`}
        >
          <Page />
        </FormProvider>,
      );

      expect(document.querySelector('[data-step="step_one"]')).not.toBeNull();
      const link = document.querySelector<HTMLAnchorElement>(`a[href="#ord-${order}-f_second"]`);
      expect(link).not.toBeNull();

      act(() => {
        if (link !== null) fireEvent.click(link);
      });

      expect(document.querySelector('[data-step="step_two"]')).not.toBeNull();
      const target = document.getElementById(`ord-${order}-f_second`);
      expect(target).not.toBeNull();
      // The collapsed section expanded and focus landed on the input rather than the step heading.
      expect(target?.closest('[hidden]')).toBeNull();
      expect(document.activeElement).toBe(target);
    },
  );

  it.each([{ order: 'summary-before-form' as const }, { order: 'form-before-summary' as const }])(
    'falls back to the step heading and clears coordinator state when cross-step reveal targets a non-focusable wrapper ($order)',
    async ({ order }) => {
      const user = userEvent.setup();
      let coordinator: RevealCoordinator | undefined;

      function TargetControl(props: ControlComponentProps): ReactElement {
        if (props.field.fieldId === 'f_third') {
          return (
            <div id={props.controlId} role="group" aria-labelledby={`${props.controlId}-label`} />
          );
        }
        return (
          <input
            id={props.controlId}
            value={typeof props.value === 'string' ? props.value : ''}
            onChange={(event) => props.setValue(event.target.value)}
          />
        );
      }

      function Page(): ReactElement {
        const translate = useFormatMessage('en');
        coordinator = useRevealCoordinator();
        const summary = <ErrorSummary translate={translate} />;
        const form = <RenderedForm translate={translate} components={{ text: TargetControl }} />;
        return order === 'summary-before-form' ? (
          <>
            {summary}
            {form}
          </>
        ) : (
          <>
            {form}
            {summary}
          </>
        );
      }

      // `step_one` and `step_two` have zero problems so `step_three` is reachable from `step_one`.
      render(
        <FormProvider
          compiled={WIZARD_SCHEMA}
          initialValues={{ f_first: 'Alice', f_second: 'Bob', f_items: ['a', 'b'] }}
          access={WIZARD_ACCESS}
          showErrors="always"
          idPrefix={`step-nofocus-${order}`}
        >
          <Page />
        </FormProvider>,
      );

      expect(document.querySelector('[data-step="step_one"]')).not.toBeNull();
      const link = screen.getByRole('link', { name: /Third field/ });

      await user.click(link);

      expect(document.querySelector('[data-step="step_three"]')).not.toBeNull();
      expect(document.getElementById(`step-nofocus-${order}-f_third`)).not.toBeNull();
      // Neither `useRevealTarget` nor `StepView` could focus the wrapper, so `StepView` claimed
      // the pending coordinator entry and moved focus to the step heading instead.
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Step Three' }));
      expect(coordinator?.peek('step_three')).toBeUndefined();
    },
  );

  it('focuses the target when a custom LayoutComponents.step replaces StepView', () => {
    const customLayout: LayoutComponents = {
      step: ({ node }) => {
        if (node.kind !== 'step') return null;
        return (
          <div data-custom-step={node.stepId}>
            {node.stepId === 'step_two' ? (
              <input id="cstep-f_second" aria-label="Custom second" />
            ) : (
              <input id="cstep-f_first" aria-label="Custom first" />
            )}
          </div>
        );
      },
    };

    function Page(): ReactElement {
      const translate = useFormatMessage('en');
      return (
        <>
          <ErrorSummary translate={translate} />
          <RenderedForm translate={translate} layout={customLayout} />
        </>
      );
    }

    render(
      <FormProvider
        compiled={WIZARD_SCHEMA}
        initialValues={{ f_first: 'Alice' }}
        access={WIZARD_ACCESS}
        showErrors="always"
        idPrefix="cstep"
      >
        <Page />
      </FormProvider>,
    );

    const link = document.querySelector<HTMLAnchorElement>('a[href="#cstep-f_second"]');
    expect(link).not.toBeNull();
    act(() => {
      if (link !== null) fireEvent.click(link);
    });

    expect(document.querySelector('[data-custom-step="step_two"]')).not.toBeNull();
    expect(document.activeElement).toBe(document.getElementById('cstep-f_second'));
  });

  it('refuses unreachable or hidden wizard steps and clears its pending request on teardown', () => {
    let revealTarget: RevealTarget | undefined;
    let coordinator: RevealCoordinator | undefined;
    let wizard: Wizard | undefined;
    let setShowCaller: ((show: boolean) => void) | undefined;

    function Caller(): ReactElement {
      revealTarget = useRevealTarget(WIZARD_SCHEMA.fields);
      return <span data-caller="" />;
    }

    function Observer(): ReactElement {
      coordinator = useRevealCoordinator();
      wizard = useWizard();
      const [showCaller, updateShow] = useState(true);
      setShowCaller = updateShow;
      return showCaller ? <Caller /> : <span />;
    }

    // `f_first` is empty -> `step_one` has 1 problem -> `step_two` and `step_three` are unreachable.
    const view = render(
      <FormProvider
        compiled={WIZARD_SCHEMA}
        initialValues={{}}
        access={WIZARD_ACCESS}
        showErrors="always"
        idPrefix="guard"
      >
        <Observer />
      </FormProvider>,
    );

    expect(revealTarget?.('guard-f_second', 'step_two')).toBe(false);
    expect(revealTarget?.('guard-f_missing', 'step_hidden')).toBe(false);
    expect(wizard?.stepId).toBe('step_one');
    expect(coordinator?.peek('step_two')).toBeUndefined();

    // Now answer `f_first` indirectly by navigating to step_two? Wait: make step_two reachable by
    // providing an initial value in a fresh mount, then verify teardown clears pending reveal.
    view.unmount();

    render(
      <FormProvider
        compiled={WIZARD_SCHEMA}
        initialValues={{ f_first: 'Alice' }}
        access={WIZARD_ACCESS}
        showErrors="always"
        idPrefix="teardown"
      >
        <Observer />
      </FormProvider>,
    );

    // Request reveal for `step_two` while no DOM target exists; `Observer` mounts no `RenderedForm`,
    // so `step_two` remains pending in the coordinator.
    act(() => {
      const ok = revealTarget?.('teardown-f_second', 'step_two');
      expect(ok).toBe(true);
    });
    expect(coordinator?.peek('step_two')?.targetId).toBe('teardown-f_second');

    // Unmounting the caller clears its pending reveal entry.
    act(() => {
      setShowCaller?.(false);
    });
    expect(coordinator?.peek('step_two')).toBeUndefined();
  });
});

describe('ErrorSummary verdict announcement claim across remounts', () => {
  it('focuses once per refused submit and does not re-steal focus when ErrorSummary remounts', async () => {
    const schema: CompiledSchema = {
      schemaId: 'verdict_claim',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_name', primitive: 'string', control: 'text', labelKey: 'l.name' },
        { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'l.note' },
      ],
      rules: [
        {
          ruleId: 'r_name',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_name',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: true },
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.sec',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_name', colSpan: 1 },
            { kind: 'field', fieldId: 'f_note', colSpan: 1 },
          ],
        },
      ],
      messages: messagesOf({ 'l.sec': 'Details', 'l.name': 'Name', 'l.note': 'Note' }),
    };

    let handle: FormHandle | undefined;
    let setSummaryKey: ((key: number) => void) | undefined;

    function Page(): ReactElement {
      const translate = useFormatMessage('en');
      handle = useForm();
      const [summaryKey, updateKey] = useState(0);
      setSummaryKey = updateKey;
      return (
        <>
          <ErrorSummary key={summaryKey} translate={translate} />
          <RenderedForm translate={translate} />
        </>
      );
    }

    render(
      <FormProvider
        compiled={schema}
        initialValues={{}}
        access={[
          { fieldId: 'f_name', access: 'read_write' },
          { fieldId: 'f_note', access: 'read_write' },
        ]}
        idPrefix="vc"
      >
        <Page />
      </FormProvider>,
    );

    const nameInput = document.getElementById('vc-f_name');
    const noteInput = document.getElementById('vc-f_note');
    expect(nameInput).not.toBeNull();
    expect(noteInput).not.toBeNull();

    // First refused submit claims sequence 1 and focuses `f_name`.
    await act(async () => {
      await handle?.handleSubmit(vi.fn());
    });
    expect(document.activeElement).toBe(nameInput);

    // User moves focus to `f_note`, then `ErrorSummary` remounts (e.g. responsive breakpoint).
    act(() => {
      noteInput?.focus();
    });
    expect(document.activeElement).toBe(noteInput);

    act(() => {
      setSummaryKey?.(1);
    });
    // Remounted summary must NOT re-claim sequence 1 or steal focus from `f_note`.
    expect(document.activeElement).toBe(noteInput);

    // A second refused submit advances `verdictSequence` to 2 and moves focus again.
    await act(async () => {
      await handle?.handleSubmit(vi.fn());
    });
    expect(document.activeElement).toBe(nameInput);
  });
});

describe('SignatureEntry consuming field.maySign', () => {
  const SIG_SCHEMA: CompiledSchema = {
    schemaId: 'sig_maysign',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_lock', primitive: 'boolean', control: 'checkbox', labelKey: 'l.lock' },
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
          kind: 'not',
          args: [{ kind: 'path', path: 'f_lock' }],
        },
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.sec',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_sig', colSpan: 1 }],
      },
    ],
    messages: {
      'l.sec': { en: message('Sign') },
      'l.lock': { en: message('Lock') },
      'l.sig': { en: message('Consent signature') },
    },
  };

  it('offers capture action when field.maySign is true and hides it when field.maySign is false', () => {
    let observedMaySign: boolean | undefined;

    function Page(): ReactElement {
      const translate = useFormatMessage('en');
      const sigField = useField('f_sig');
      observedMaySign = sigField.maySign;
      return <RenderedForm translate={translate} />;
    }

    const captureSignature = vi.fn(async () => undefined);
    const view = render(
      <FormProvider
        compiled={SIG_SCHEMA}
        initialValues={{ f_lock: false }}
        access={[
          { fieldId: 'f_lock', access: 'read_write' },
          { fieldId: 'f_sig', access: 'read_write' },
        ]}
        idPrefix="sig-rw"
      >
        <HostActionsContext.Provider value={{ captureSignature }}>
          <Page />
        </HostActionsContext.Provider>
      </FormProvider>,
    );

    expect(observedMaySign).toBe(true);
    expect(
      screen.getByRole('button', { name: formCopy('en').captureSignature('Consent signature') }),
    ).toBeDefined();
    view.unmount();

    // When `enabled` rule fails, `maySign` is false and the sign button is not rendered.
    render(
      <FormProvider
        compiled={SIG_SCHEMA}
        initialValues={{ f_lock: true }}
        access={[
          { fieldId: 'f_lock', access: 'read_write' },
          { fieldId: 'f_sig', access: 'read_write' },
        ]}
        idPrefix="sig-locked"
      >
        <HostActionsContext.Provider value={{ captureSignature }}>
          <Page />
        </HostActionsContext.Provider>
      </FormProvider>,
    );

    expect(observedMaySign).toBe(false);
    expect(
      screen.queryByRole('button', { name: formCopy('en').captureSignature('Consent signature') }),
    ).toBeNull();
  });
});

/** One required text field, which is the target every reveal case below resolves. */
const FOCUS_SCHEMA: CompiledSchema = {
  schemaId: 'web_reveal_focus',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [{ fieldId: 'f_target', primitive: 'string', control: 'text', labelKey: 'l.target' }],
  rules: [
    {
      ruleId: 'r_target',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_target',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.sec',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_target', colSpan: 1 }],
    },
  ],
  messages: messagesOf({ 'l.sec': 'Details', 'l.target': 'Target field' }),
};

const FOCUS_ACCESS: readonly AccessEntry[] = [{ fieldId: 'f_target', access: 'read_write' }];

/** The same field inside a section a reader has to expand before it can be reached. */
const COLLAPSED_FOCUS_SCHEMA: CompiledSchema = {
  ...FOCUS_SCHEMA,
  schemaId: 'web_reveal_focus_collapsed',
  layout: [
    {
      kind: 'section',
      titleKey: 'l.sec',
      columns: 1,
      collapsible: true,
      defaultExpanded: false,
      children: [{ kind: 'field', fieldId: 'f_target', colSpan: 1 }],
    },
  ],
};

const TWO_FOCUS_ACCESS: readonly AccessEntry[] = [
  ...FOCUS_ACCESS,
  { fieldId: 'f_second', access: 'read_write' },
];

/** Two required fields for refusal ordering and empty-target fallback cases. */
function twoFieldFocusSchema(schemaId: string): CompiledSchema {
  return {
    ...FOCUS_SCHEMA,
    schemaId,
    fields: [
      ...FOCUS_SCHEMA.fields,
      { fieldId: 'f_second', primitive: 'string', control: 'text', labelKey: 'l.second' },
    ],
    rules: [
      ...(FOCUS_SCHEMA.rules ?? []),
      {
        ruleId: 'r_second',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_second',
        evaluateOn: 'client',
        expr: { kind: 'literal', domain: 'boolean', value: true },
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.sec',
        columns: 1,
        children: [
          { kind: 'field', fieldId: 'f_target', colSpan: 1 },
          { kind: 'field', fieldId: 'f_second', colSpan: 1 },
        ],
      },
    ],
    messages: messagesOf({
      'l.sec': 'Details',
      'l.target': 'Target field',
      'l.second': 'Second',
    }),
  };
}

/** A host control slot that paints the binding's id on a wrapper and renders `content` inside it. */
function wrapperPainting(content: ReactNode): ControlComponent {
  return function PaintedWrapper(props: ControlComponentProps): ReactElement {
    return <div id={props.controlId}>{content}</div>;
  };
}

/**
 * A host control slot whose container is the only thing it paints.
 *
 * The container is a named `role="group"`, so the issue list marks it `aria-invalid`; it holds
 * nothing a reveal could focus, which is the state the announcement fallback answers.
 */
function groupOnlyWrapper(props: ControlComponentProps): ReactElement {
  return <div id={props.controlId} role="group" aria-labelledby={`${props.controlId}-label`} />;
}

interface RevealFocusCase {
  readonly name: string;
  readonly component: ControlComponent;
}

/**
 * What a reveal may land on inside a host wrapper, and what it must step over on the way.
 *
 * Every case paints one `[data-focus-target]` element, which is the only acceptable destination:
 * a fixture that pinned the wrapper would pass while focus sat on markup the browser cannot focus.
 * Each rejected sibling is one rule the reveal has to agree with the browser on.
 */
const REVEAL_FOCUS_CASES: readonly RevealFocusCase[] = [
  {
    name: 'a native control the id is painted on',
    component: function NativeControl(props: ControlComponentProps): ReactElement {
      return <input id={props.controlId} data-focus-target="" />;
    },
  },
  {
    name: 'a wrapper the host made programmatically focusable with tabIndex -1',
    component: function ProgrammaticWrapper(props: ControlComponentProps): ReactElement {
      return (
        <div id={props.controlId} tabIndex={-1} data-focus-target="">
          <input />
        </div>
      );
    },
  },
  {
    name: 'a control after a disabled one',
    component: wrapperPainting(
      <>
        <button type="button" disabled>
          Unavailable
        </button>
        <input data-focus-target="" />
      </>,
    ),
  },
  {
    name: 'a control after one that blurs itself during focus',
    component: wrapperPainting(
      <>
        <button
          type="button"
          onFocus={(event) => {
            event.currentTarget.blur();
          }}
        >
          Unavailable
        </button>
        <input data-focus-target="" />
      </>,
    ),
  },
  {
    name: 'a control outside a [hidden] branch',
    component: wrapperPainting(
      <>
        <div hidden>
          <input />
        </div>
        <input data-focus-target="" />
      </>,
    ),
  },
  {
    name: 'a control outside a [hidden] branch whose author style overrides display',
    component: wrapperPainting(
      <>
        <div hidden style={{ display: 'grid' }}>
          <input />
        </div>
        <input data-focus-target="" />
      </>,
    ),
  },
  {
    name: 'a control outside a display: none branch',
    component: wrapperPainting(
      <>
        <div style={{ display: 'none' }}>
          <input />
        </div>
        <input data-focus-target="" />
      </>,
    ),
  },
  {
    name: 'a control beside a visibility: hidden one',
    component: wrapperPainting(
      <>
        <input style={{ visibility: 'hidden' }} />
        <input data-focus-target="" />
      </>,
    ),
  },
  {
    name: 'a control beside a visibility: collapse one',
    component: wrapperPainting(
      <>
        <input style={{ visibility: 'collapse' }} />
        <input data-focus-target="" />
      </>,
    ),
  },
  {
    name: 'a control outside an inert subtree',
    component: wrapperPainting(
      <>
        <div inert>
          <input />
        </div>
        <input data-focus-target="" />
      </>,
    ),
  },
  {
    name: 'a control outside an aria-hidden subtree',
    component: wrapperPainting(
      <>
        <div aria-hidden="true">
          <input />
        </div>
        <input data-focus-target="" />
      </>,
    ),
  },
  {
    name: 'a control outside a disabled fieldset',
    component: wrapperPainting(
      <>
        <fieldset disabled>
          <input />
        </fieldset>
        <input data-focus-target="" />
      </>,
    ),
  },
  {
    name: 'a control inside the first legend of a disabled fieldset',
    component: wrapperPainting(
      <fieldset disabled>
        <legend>
          <input data-focus-target="" />
        </legend>
        <input />
      </fieldset>,
    ),
  },
  {
    name: 'the summary of a closed details element',
    component: wrapperPainting(
      <details>
        <summary data-focus-target="">More details</summary>
        <input />
      </details>,
    ),
  },
  {
    name: 'an aria-disabled control, which stays focusable',
    component: wrapperPainting(
      <button type="button" aria-disabled="true" data-focus-target="">
        Labels
      </button>,
    ),
  },
  {
    name: 'the tab stop of a roving tabindex list',
    component: wrapperPainting(
      <>
        <button type="button" tabIndex={-1}>
          First
        </button>
        <button type="button" tabIndex={0} data-focus-target="">
          Second
        </button>
      </>,
    ),
  },
  {
    name: 'the checked radio of a group whose unchecked option comes first',
    component: wrapperPainting(
      <>
        <input type="radio" name="reveal-group" />
        <input type="radio" name="reveal-group" defaultChecked data-focus-target="" />
      </>,
    ),
  },
  {
    name: 'the first control in document order when both carry a positive tabindex',
    component: wrapperPainting(
      <>
        <button type="button" tabIndex={2} data-focus-target="">
          First
        </button>
        <button type="button" tabIndex={1}>
          Second
        </button>
      </>,
    ),
  },
];

describe('reveal focus resolution', () => {
  /**
   * Mounts the announced failures above a form whose text control `component` paints, plus any
   * extra UI a case drives, so a host slot and a product control reach one reveal path.
   */
  function mountFocusForm({
    prefix,
    component,
    schema = FOCUS_SCHEMA,
    access = FOCUS_ACCESS,
    extraItems,
    extra,
  }: {
    readonly prefix: string;
    readonly component: ControlComponent;
    readonly schema?: CompiledSchema;
    readonly access?: readonly AccessEntry[];
    readonly extraItems?: readonly RenderErrorInput[];
    readonly extra?: ReactNode;
  }): void {
    function Page(): ReactElement {
      const translate = useFormatMessage('en');
      return (
        <>
          <ErrorSummary translate={translate} extraItems={extraItems} />
          <RenderedForm translate={translate} components={{ text: component }} />
          {extra}
        </>
      );
    }
    render(
      <FormProvider
        compiled={schema}
        initialValues={{}}
        access={access}
        showErrors="always"
        idPrefix={prefix}
      >
        <Page />
      </FormProvider>,
    );
  }

  /** Follows the summary's link to the target control, which is how a reader asks for it. */
  function revealThroughSummary(): void {
    fireEvent.click(screen.getByRole('link', { name: /Target field/ }));
  }

  /** The submit a reader presses, refused because the required field is still empty. */
  function SubmitTrigger(): ReactElement {
    const form = useForm();
    return (
      <button type="button" onClick={() => void form.handleSubmit(() => undefined)}>
        Submit
      </button>
    );
  }

  it.each(REVEAL_FOCUS_CASES)('focuses $name', ({ component }) => {
    mountFocusForm({ prefix: 'focus-case', component });
    revealThroughSummary();
    const expected = document.querySelector('[data-focus-target]');
    expect(expected).not.toBeNull();
    expect(document.activeElement).toBe(expected);
  });

  it('focuses inside a target inside a collapsed section once that section expands', () => {
    mountFocusForm({
      schema: COLLAPSED_FOCUS_SCHEMA,
      prefix: 'collapsed-focus',
      component: wrapperPainting(<input data-focus-target="" />),
    });
    const toggle = screen.getByRole('button', { name: /Show Details/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    revealThroughSummary();

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(document.querySelector('[data-focus-target]'));
  });

  it('reports no reveal when the target holds nothing to focus', () => {
    let reveal: RevealTarget | undefined;
    /** Hands the session's reveal over after the commit, never during render. */
    function Capture({ onMount }: { readonly onMount: (next: RevealTarget) => void }): null {
      const session = useRevealTarget();
      useEffect(() => {
        onMount(session);
      }, [onMount, session]);
      return null;
    }
    mountFocusForm({
      prefix: 'empty-target',
      component: groupOnlyWrapper,
      extra: (
        <Capture
          onMount={(next) => {
            reveal = next;
          }}
        />
      ),
    });

    expect(reveal?.('empty-target-f_target')).toBe(false);
    expect(document.activeElement).toBe(document.body);
  });

  it('preserves default fragment navigation without moving focus when a summary link targets a non-focusable container', async () => {
    const user = userEvent.setup();
    mountFocusForm({
      prefix: 'link-no-focus',
      component: groupOnlyWrapper,
    });

    const link = screen.getByRole('link', { name: /Target field/ });
    const summary = document.querySelector('[data-error-summary]');
    const container = document.getElementById('link-no-focus-f_target');
    expect(summary).not.toBeNull();
    expect(container).not.toBeNull();

    let defaultPrevented: boolean | undefined;
    const observeClick = (event: MouseEvent): void => {
      if (event.target === link) defaultPrevented = event.defaultPrevented;
    };
    document.addEventListener('click', observeClick);
    try {
      await user.click(link);
    } finally {
      document.removeEventListener('click', observeClick);
    }

    expect(defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(link);
    expect(document.activeElement).not.toBe(summary);
    expect(document.activeElement).not.toBe(container);
  });

  it('focuses a programmatic-only descendant without adding a tab stop to its wrapper', () => {
    mountFocusForm({
      prefix: 'programmatic-focus',
      component: wrapperPainting(<input tabIndex={-1} data-focus-target="" />),
    });

    revealThroughSummary();

    expect(document.activeElement).toBe(document.querySelector('[data-focus-target]'));
    expect(
      document.getElementById('programmatic-focus-f_target')?.getAttribute('tabindex'),
    ).toBeNull();
  });

  it('focuses inside the first invalid wrapper after a refused submit', async () => {
    mountFocusForm({
      prefix: 'refuse-wrapper',
      component: wrapperPainting(<input data-focus-target="" />),
      extra: <SubmitTrigger />,
    });
    const submit = screen.getByRole('button', { name: 'Submit' });
    submit.focus();
    fireEvent.click(submit);

    await waitFor(() => {
      expect(document.activeElement).toBe(document.querySelector('[data-focus-target]'));
    });
  });

  it('focuses the first invalid target when the session prefix needs id encoding', async () => {
    const user = userEvent.setup();
    mountFocusForm({
      prefix: 'order form',
      component: wrapperPainting(<input />),
      extra: <SubmitTrigger />,
    });
    const destination = screen.getByRole('textbox');
    expect(document.getElementById('order%20form-f_target')).not.toBeNull();

    await user.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => {
      expect(document.activeElement).toBe(destination);
    });
  });

  it('falls back to the announcement when a collapsed target holds nothing to focus', async () => {
    mountFocusForm({
      schema: COLLAPSED_FOCUS_SCHEMA,
      prefix: 'collapsed-refuse',
      component: groupOnlyWrapper,
      extra: <SubmitTrigger />,
    });
    const toggle = screen.getByRole('button', { name: /Show Details/ });
    const submit = screen.getByRole('button', { name: 'Submit' });
    submit.focus();
    fireEvent.click(submit);

    await waitFor(() => {
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
    });
    expect(document.activeElement).toBe(document.querySelector('[data-error-summary]'));
  });

  it('focuses the first painted target when a host issue is listed after another failure', async () => {
    const schema = twoFieldFocusSchema('web_reveal_focus_issue_order');
    mountFocusForm({
      prefix: 'ordered-refuse',
      schema: {
        ...schema,
        rules: (schema.rules ?? []).filter((rule) => rule.ruleId === 'r_second'),
      },
      access: TWO_FOCUS_ACCESS,
      component: wrapperPainting(<input />),
      // Host issues follow session issues, but this one names the first control on the page.
      extraItems: [
        { targetId: 'ordered-refuse-f_target', message: 'The first field needs attention.' },
      ],
      extra: <SubmitTrigger />,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => {
      expect(document.activeElement).toBe(document.querySelector('#ordered-refuse-f_target input'));
    });
  });

  it('falls back to the announcement when an unmarkable empty wrapper precedes another failure', async () => {
    mountFocusForm({
      prefix: 'unmarkable-refuse',
      schema: twoFieldFocusSchema('web_reveal_focus_unmarkable'),
      access: TWO_FOCUS_ACCESS,
      component: function EmptyThenNative(props: ControlComponentProps): ReactElement {
        if (props.field.fieldId === 'f_target') {
          return (
            <div id={props.controlId}>
              <span>No control is available for this answer.</span>
            </div>
          );
        }
        return <input id={props.controlId} data-focus-target="" />;
      },
      extra: <SubmitTrigger />,
    });
    const second = document.getElementById('unmarkable-refuse-f_second');
    expect(
      document.getElementById('unmarkable-refuse-f_target')?.getAttribute('aria-invalid'),
    ).toBeNull();
    expect(second?.getAttribute('aria-invalid')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => {
      expect(document.activeElement).toBe(document.querySelector('[data-error-summary]'));
    });
  });

  it('falls back to the announcement when the first invalid target holds nothing to focus', async () => {
    mountFocusForm({
      prefix: 'refuse',
      component: groupOnlyWrapper,
      extra: <SubmitTrigger />,
    });
    // This is the marked-wrapper fallback, rather than the unmarkable-wrapper case above.
    expect(document.querySelector('[aria-invalid="true"]')?.id).toBe('refuse-f_target');

    const submit = screen.getByRole('button', { name: 'Submit' });
    submit.focus();
    expect(document.activeElement).toBe(submit);
    fireEvent.click(submit);

    await waitFor(() => {
      expect(document.activeElement).toBe(document.querySelector('[data-error-summary]'));
    });
  });
});
