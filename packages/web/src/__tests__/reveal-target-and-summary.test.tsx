// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import type { ReactElement } from 'react';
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
    expect(extra?.stepId).toBe('step_three');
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
