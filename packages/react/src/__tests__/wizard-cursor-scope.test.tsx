// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AccessEntry,
  CompiledMessage,
  CompiledSchema,
  ExprNode,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { FormProvider, useForm, useWizard } from '@azx-pbc/axiom-react';
import type { FormHandle, Wizard } from '@azx-pbc/axiom-react';

/**
 * What one provider's wizard cursor answers when two callers name different starting steps.
 *
 * `useWizard` keeps one cursor per session (`FormProvider` owns a single `WizardCursor`), and
 * its docstring states the contract tested here: "every `useWizard` caller in this provider sees
 * the same step and the same visited history, and a move from one moves both."
 *
 * When multiple callers supply starting steps (or when `FormProvider` carries an undeclared or
 * hidden `initialStepId`), all callers converge on one cursor step and stay synchronized across
 * navigation.
 */

afterEach(cleanup);

function plain(source: string): CompiledMessage {
  return { source, nodes: [{ kind: 'content', value: source }], locale: 'en' };
}

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

/** Two pages: the first carries a required value, the second carries nothing required. */
const SCHEMA: CompiledSchema = {
  schemaId: 'wizard_cursor_scope_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_ref', primitive: 'string', control: 'text' },
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
  ],
  messages: {
    'step.one': { en: plain('One') },
    'step.two': { en: plain('Two') },
    'required.ref': { en: plain('The reference is required.') },
  },
  rules: [
    {
      ruleId: 'r_ref_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_ref',
      evaluateOn: 'client',
      expr: TRUE,
      messageKey: 'required.ref',
    },
  ],
  layout: [
    {
      kind: 'wizard',
      children: [
        {
          kind: 'step',
          stepId: 'w_one',
          titleKey: 'step.one',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_ref', colSpan: 1 }],
        },
        {
          kind: 'step',
          stepId: 'w_two',
          titleKey: 'step.two',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_note', colSpan: 1 }],
        },
      ],
    },
  ],
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_ref', access: 'read_write' },
  { fieldId: 'f_note', access: 'read_write' },
];

const VALUES: Readonly<Record<string, WireValue>> = {};

interface WizardRecorder {
  readonly wizards: Map<string, Wizard>;
  readonly moves: Map<string, () => void>;
}

function Caller({
  recorder,
  id,
  initialStepId,
}: {
  readonly recorder: WizardRecorder;
  readonly id: string;
  readonly initialStepId?: string;
}): React.ReactElement {
  const wizard = useWizard(initialStepId);
  recorder.wizards.set(id, wizard);
  recorder.moves.set(id, wizard.next);
  return <p data-caller={id} data-step={wizard.stepId ?? ''} />;
}

function wizardOf(recorder: WizardRecorder, id: string): Wizard {
  const wizard = recorder.wizards.get(id);
  if (wizard === undefined) throw new Error(`${id} never rendered`);
  return wizard;
}

describe('two callers of one provider cursor that start on different steps', () => {
  it('answers one step, one canAdvance and one blockedBy, as the hook promises', () => {
    const recorder: WizardRecorder = { wizards: new Map(), moves: new Map() };
    render(
      <FormProvider compiled={SCHEMA} initialValues={VALUES} access={ACCESS}>
        <Caller recorder={recorder} id="header" initialStepId="w_two" />
        <Caller recorder={recorder} id="footer" />
      </FormProvider>,
    );

    const header = wizardOf(recorder, 'header');
    const footer = wizardOf(recorder, 'footer');
    // The shared cursor's promise: one step, one answer about leaving it.
    expect(header.stepId).toBe(footer.stepId);
    expect(header.canAdvance).toBe(footer.canAdvance);
    expect(header.blockedBy).toEqual(footer.blockedBy);

    // And one move is one move: the caller that moved and the one that did not agree after it.
    act(() => recorder.moves.get('header')?.());
    expect(wizardOf(recorder, 'footer').stepId).toBe(wizardOf(recorder, 'header').stepId);
  });

  it('keeps both callers on one step when they supply conflicting initialStepIds or mount in reverse order', () => {
    const conflicting: WizardRecorder = { wizards: new Map(), moves: new Map() };
    render(
      <FormProvider compiled={SCHEMA} initialValues={VALUES} access={ACCESS}>
        <Caller recorder={conflicting} id="first" initialStepId="w_two" />
        <Caller recorder={conflicting} id="second" initialStepId="w_one" />
      </FormProvider>,
    );

    const first = wizardOf(conflicting, 'first');
    const second = wizardOf(conflicting, 'second');
    expect(first.stepId).toBe('w_two');
    expect(second.stepId).toBe('w_two');
    expect(first.canAdvance).toBe(second.canAdvance);
    expect(first.blockedBy).toEqual(second.blockedBy);

    cleanup();

    const reversed: WizardRecorder = { wizards: new Map(), moves: new Map() };
    render(
      <FormProvider compiled={SCHEMA} initialValues={VALUES} access={ACCESS}>
        <Caller recorder={reversed} id="footer" />
        <Caller recorder={reversed} id="header" initialStepId="w_two" />
      </FormProvider>,
    );

    expect(wizardOf(reversed, 'footer').stepId).toBe('w_two');
    expect(wizardOf(reversed, 'header').stepId).toBe('w_two');
    expect(wizardOf(reversed, 'footer').canAdvance).toBe(wizardOf(reversed, 'header').canAdvance);
    expect(wizardOf(reversed, 'footer').blockedBy).toEqual(wizardOf(reversed, 'header').blockedBy);
  });

  it('renders the requested initialStepId during SSR before layout effects run', () => {
    const recorder: WizardRecorder = { wizards: new Map(), moves: new Map() };
    const html = renderToStaticMarkup(
      <FormProvider compiled={SCHEMA} initialValues={VALUES} access={ACCESS}>
        <Caller recorder={recorder} id="ssr" initialStepId="w_two" />
      </FormProvider>,
    );
    expect(html).toContain('data-step="w_two"');
  });

  it('ignores an undeclared initialStepId on FormProvider so callers agree and navigation never gets stuck', () => {
    const valuesWithRef: Readonly<Record<string, WireValue>> = { f_ref: 'ready' };

    // SSR and client mount both fall back cleanly when FormProvider receives an undeclared id.
    const ssrRecorder: WizardRecorder = { wizards: new Map(), moves: new Map() };
    const ssrHtml = renderToStaticMarkup(
      <FormProvider
        compiled={SCHEMA}
        initialValues={valuesWithRef}
        access={ACCESS}
        initialStepId="bogus"
      >
        <Caller recorder={ssrRecorder} id="a" />
        <Caller recorder={ssrRecorder} id="b" />
      </FormProvider>,
    );
    expect(ssrHtml).toContain('data-caller="a" data-step="w_one"');
    expect(ssrHtml).toContain('data-caller="b" data-step="w_one"');

    // Sibling callers mixing useWizard() and useWizard('w_two') converge on one step instead of
    // splitting permanently when FormProvider was given an undeclared initialStepId.
    const mixed: WizardRecorder = { wizards: new Map(), moves: new Map() };
    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={valuesWithRef}
        access={ACCESS}
        initialStepId="bogus"
      >
        <Caller recorder={mixed} id="plain" />
        <Caller recorder={mixed} id="seeded" initialStepId="w_two" />
      </FormProvider>,
    );
    expect(wizardOf(mixed, 'plain').stepId).toBe('w_two');
    expect(wizardOf(mixed, 'seeded').stepId).toBe('w_two');

    // Moving previous() then next() advances cleanly rather than getting stuck on "bogus".
    act(() => wizardOf(mixed, 'plain').previous());
    expect(wizardOf(mixed, 'plain').stepId).toBe('w_one');
    expect(wizardOf(mixed, 'seeded').stepId).toBe('w_one');

    act(() => wizardOf(mixed, 'plain').next());
    expect(wizardOf(mixed, 'plain').stepId).toBe('w_two');
    expect(wizardOf(mixed, 'seeded').stepId).toBe('w_two');

    cleanup();

    // Even with no caller-level seed, FormProvider initialStepId="bogus" starts on w_one and
    // wizard.next() advances to w_two on the first press.
    const unseeded: WizardRecorder = { wizards: new Map(), moves: new Map() };
    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={valuesWithRef}
        access={ACCESS}
        initialStepId="bogus"
      >
        <Caller recorder={unseeded} id="only" />
      </FormProvider>,
    );
    expect(wizardOf(unseeded, 'only').stepId).toBe('w_one');
    act(() => wizardOf(unseeded, 'only').next());
    expect(wizardOf(unseeded, 'only').stepId).toBe('w_two');
  });

  it('advances from a reconciled hidden initialStepId immediately and leaves the skipped step unvisited', () => {
    const fourStepSchema: CompiledSchema = {
      schemaId: 'wizard_hidden_initial_step',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_show_step2', primitive: 'boolean', control: 'switch' },
        { fieldId: 'f_show_step4', primitive: 'boolean', control: 'switch' },
        { fieldId: 'f_a', primitive: 'string', control: 'text' },
        { fieldId: 'f_b', primitive: 'string', control: 'text' },
        { fieldId: 'f_c', primitive: 'string', control: 'text' },
        { fieldId: 'f_d', primitive: 'string', control: 'text' },
      ],
      messages: {
        'step.1': { en: plain('Step 1') },
        'step.2': { en: plain('Step 2') },
        'step.3': { en: plain('Step 3') },
        'step.4': { en: plain('Step 4') },
      },
      layout: [
        {
          kind: 'wizard',
          children: [
            {
              kind: 'step',
              stepId: 'step1',
              titleKey: 'step.1',
              columns: 1,
              children: [{ kind: 'field', fieldId: 'f_a', colSpan: 1 }],
            },
            {
              kind: 'step',
              stepId: 'step2',
              titleKey: 'step.2',
              columns: 1,
              visibleWhen: {
                kind: 'compare',
                op: '==',
                args: [
                  { kind: 'path', path: 'f_show_step2' },
                  { kind: 'literal', domain: 'boolean', value: true },
                ],
              },
              children: [{ kind: 'field', fieldId: 'f_b', colSpan: 1 }],
            },
            {
              kind: 'step',
              stepId: 'step3',
              titleKey: 'step.3',
              columns: 1,
              children: [{ kind: 'field', fieldId: 'f_c', colSpan: 1 }],
            },
            {
              kind: 'step',
              stepId: 'step4',
              titleKey: 'step.4',
              columns: 1,
              visibleWhen: {
                kind: 'compare',
                op: '==',
                args: [
                  { kind: 'path', path: 'f_show_step4' },
                  { kind: 'literal', domain: 'boolean', value: true },
                ],
              },
              children: [{ kind: 'field', fieldId: 'f_d', colSpan: 1 }],
            },
          ],
        },
      ],
    };

    const fourStepAccess: readonly AccessEntry[] = fourStepSchema.fields.map((field) => ({
      fieldId: field.fieldId,
      access: 'read_write',
    }));

    const forms = new Map<string, FormHandle>();
    function Harness({
      recorder,
      id,
    }: {
      readonly recorder: WizardRecorder;
      readonly id: string;
    }): React.ReactElement {
      const form = useForm();
      const wizard = useWizard();
      forms.set(id, form);
      recorder.wizards.set(id, wizard);
      recorder.moves.set(id, wizard.next);
      return <p data-caller={id} data-step={wizard.stepId ?? ''} />;
    }

    const statusOf = (wizard: Wizard, stepId: string): string | undefined =>
      wizard.steps.find((step) => step.stepId === stepId)?.status;

    // Case 1: Declared-but-hidden middle step (`step2`) reconciles to `step3`, `next()` moves
    // immediately to `step4`, and revealing `step2` afterward reports `unvisited`.
    const middleHidden: WizardRecorder = { wizards: new Map(), moves: new Map() };
    render(
      <FormProvider
        compiled={fourStepSchema}
        initialValues={{ f_show_step2: false, f_show_step4: true }}
        access={fourStepAccess}
        initialStepId="step2"
      >
        <Harness recorder={middleHidden} id="middle" />
      </FormProvider>,
    );

    expect(wizardOf(middleHidden, 'middle').stepId).toBe('step3');
    act(() => wizardOf(middleHidden, 'middle').next());
    expect(wizardOf(middleHidden, 'middle').stepId).toBe('step4');

    act(() => {
      forms.get('middle')?.setValue('f_show_step2', true);
    });
    expect(wizardOf(middleHidden, 'middle').visibleStepIds).toEqual([
      'step1',
      'step2',
      'step3',
      'step4',
    ]);
    expect(statusOf(wizardOf(middleHidden, 'middle'), 'step2')).toBe('unvisited');
    expect(statusOf(wizardOf(middleHidden, 'middle'), 'step3')).toBe('complete');
    expect(statusOf(wizardOf(middleHidden, 'middle'), 'step4')).toBe('current');

    cleanup();

    // Case 2: Symmetric declared-but-hidden last step (`step4`) with `step2` visible reconciles
    // to `step3`, `previous()` moves immediately to `step2`, and revealing `step4` reports `unvisited`.
    const lastHidden: WizardRecorder = { wizards: new Map(), moves: new Map() };
    render(
      <FormProvider
        compiled={fourStepSchema}
        initialValues={{ f_show_step2: true, f_show_step4: false }}
        access={fourStepAccess}
        initialStepId="step4"
      >
        <Harness recorder={lastHidden} id="last" />
      </FormProvider>,
    );

    expect(wizardOf(lastHidden, 'last').stepId).toBe('step3');
    act(() => wizardOf(lastHidden, 'last').previous());
    expect(wizardOf(lastHidden, 'last').stepId).toBe('step2');

    act(() => {
      forms.get('last')?.setValue('f_show_step4', true);
    });
    expect(statusOf(wizardOf(lastHidden, 'last'), 'step4')).toBe('unvisited');
    expect(statusOf(wizardOf(lastHidden, 'last'), 'step3')).toBe('complete');
    expect(statusOf(wizardOf(lastHidden, 'last'), 'step2')).toBe('current');

    cleanup();

    // Case 3: Declared-but-hidden last step (`step4`) with `step2` also hidden reconciles to
    // `step3`, `previous()` skips hidden `step2` to land on `step1`, and revealing `step4` and
    // `step2` reports both as `unvisited`.
    const bothHidden: WizardRecorder = { wizards: new Map(), moves: new Map() };
    render(
      <FormProvider
        compiled={fourStepSchema}
        initialValues={{ f_show_step2: false, f_show_step4: false }}
        access={fourStepAccess}
        initialStepId="step4"
      >
        <Harness recorder={bothHidden} id="both" />
      </FormProvider>,
    );

    expect(wizardOf(bothHidden, 'both').stepId).toBe('step3');
    act(() => wizardOf(bothHidden, 'both').previous());
    expect(wizardOf(bothHidden, 'both').stepId).toBe('step1');

    act(() => {
      forms.get('both')?.setValue('f_show_step2', true);
      forms.get('both')?.setValue('f_show_step4', true);
    });
    expect(statusOf(wizardOf(bothHidden, 'both'), 'step2')).toBe('unvisited');
    expect(statusOf(wizardOf(bothHidden, 'both'), 'step4')).toBe('unvisited');
    expect(statusOf(wizardOf(bothHidden, 'both'), 'step3')).toBe('complete');
    expect(statusOf(wizardOf(bothHidden, 'both'), 'step1')).toBe('current');
  });
});
