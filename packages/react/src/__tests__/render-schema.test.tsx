// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { evaluatePresentation } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, LayoutNodeView, WireValue } from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  renderLayout,
  useFields,
  useFormFields,
  useLayout,
  useSchema,
  useStep,
} from '@azx-pbc/axiom-react';
import type { RenderNode, RenderTranslate, RenderWizardNode } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * Painting the tree without a prop-drilled artifact.
 *
 * `renderLayout` reads the artifact's declarations and, for a wizard, the host's cursor. Both
 * used to be the caller's problem: every intermediate component forwarded `fields` it already
 * had, and every adapter re-implemented "which step is on the screen". These cases assert the
 * session answers the first and the tree takes the second.
 */

const TRANSLATE: RenderTranslate = (key) => key;

const SCHEMA: CompiledSchema = {
  schemaId: 'render_schema_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_title', primitive: 'string', control: 'text', labelKey: 'field.title' },
    { fieldId: 'f_qty', primitive: 'integer', control: 'integer', labelKey: 'field.qty' },
  ],
  layout: [
    {
      kind: 'wizard',
      children: [
        {
          kind: 'step',
          stepId: 'step_one',
          titleKey: 'layout.one',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_title', colSpan: 1 }],
        },
        {
          kind: 'step',
          stepId: 'step_two',
          titleKey: 'layout.two',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_qty', colSpan: 1 }],
        },
      ],
    },
  ],
};

const VALUES: Readonly<Record<string, WireValue>> = { f_title: 'a', f_qty: 1 };

function presentation(): readonly LayoutNodeView[] {
  return evaluatePresentation(SCHEMA, { values: VALUES }, {});
}

function wizardOf(nodes: readonly RenderNode[]): RenderWizardNode {
  const wizard = nodes.find((node) => node.kind === 'wizard');
  if (wizard === undefined || wizard.kind !== 'wizard') throw new Error('no wizard node');
  return wizard;
}

describe('the session answers the artifact', () => {
  it('exposes the compiled artifact and its declarations to a nested component', () => {
    function Deep(): ReactElement {
      const schema = useSchema();
      const fields = useFields();
      const formFields = useFormFields();
      return (
        <>
          <span data-testid="deep">{schema.schemaId}</span>
          <span data-testid="fields">{fields.map((field) => field.fieldId).join(',')}</span>
          <span data-testid="form-fields">
            {formFields.map((field) => field.fieldId).join(',')}
          </span>
          <span data-testid="same-array">{String(formFields === fields)}</span>
        </>
      );
    }
    function Middle(): ReactElement {
      return <Deep />;
    }
    const { getByTestId } = render(
      <FormProvider compiled={SCHEMA} initialValues={VALUES}>
        <Middle />
      </FormProvider>,
    );
    expect(getByTestId('deep').textContent).toBe('render_schema_fixture');
    expect(getByTestId('fields').textContent).toBe('f_title,f_qty');
    expect(getByTestId('form-fields').textContent).toBe('f_title,f_qty');
    // Both names are one context read, so a renderer memoised on either sees one array.
    expect(getByTestId('same-array').textContent).toBe('true');
  });

  it('refuses both hooks outside a provider, naming the hook', () => {
    function Outside(): ReactElement {
      useSchema();
      return <span />;
    }
    expect(() => render(<Outside />)).toThrow(/useSchema must be called inside a FormProvider/);
    function OutsideFields(): ReactElement {
      useFields();
      return <span />;
    }
    expect(() => render(<OutsideFields />)).toThrow(
      /useFields must be called inside a FormProvider/,
    );
    function OutsideFormFields(): ReactElement {
      useFormFields();
      return <span />;
    }
    expect(() => render(<OutsideFormFields />)).toThrow(
      /useFormFields must be called inside a FormProvider/,
    );
  });

  it('paints one wizard step when the caller names it', () => {
    const tree = renderLayout({
      layout: presentation(),
      fields: SCHEMA.fields,
      translate: TRANSLATE,
      stepId: 'step_two',
    });
    const wizard = wizardOf(tree);
    expect(wizard.currentStepId).toBe('step_two');
    expect(wizard.children.map((step) => step.stepId)).toEqual(['step_two']);
    expect(wizard.children[0]?.children.map((child) => child.nodeId)).toEqual([
      'layout[0].children[1].children[0]',
    ]);
  });

  it('lists every visible step when the caller names none', () => {
    const tree = renderLayout({
      layout: presentation(),
      fields: SCHEMA.fields,
      translate: TRANSLATE,
    });
    const wizard = wizardOf(tree);
    expect(wizard.currentStepId).toBeUndefined();
    expect(wizard.children.map((step) => step.stepId)).toEqual(['step_one', 'step_two']);
  });

  it('keeps the visible steps when the named one is not on the screen', () => {
    const tree = renderLayout({
      layout: presentation(),
      fields: SCHEMA.fields,
      translate: TRANSLATE,
      stepId: 'step_retired',
    });
    const wizard = wizardOf(tree);
    expect(wizard.currentStepId).toBeUndefined();
    expect(wizard.children.map((step) => step.stepId)).toEqual(['step_one', 'step_two']);
  });
});

describe('the documented paint path', () => {
  it('renders a control from useFields and the cursor from useStep, with no prop drilled', () => {
    function Chrome(): ReactElement {
      const layout = useLayout();
      const fields = useFields();
      const step = useStep('step_two');
      const tree = renderLayout({
        layout,
        fields,
        translate: TRANSLATE,
        stepId: step.visible ? 'step_two' : 'step_one',
      });
      const wizard = wizardOf(tree);
      return (
        <span data-testid="current">
          {wizard.currentStepId === undefined ? 'none' : (wizard.children[0]?.stepId ?? 'none')}
        </span>
      );
    }
    const { getByTestId } = render(
      <FormProvider compiled={SCHEMA} initialValues={VALUES}>
        <Chrome />
      </FormProvider>,
    );
    expect(getByTestId('current').textContent).toBe('step_two');
  });
});
