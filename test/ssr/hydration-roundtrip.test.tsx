// @vitest-environment jsdom
import { act, fireEvent } from '@testing-library/react';
import { useState } from 'react';
import type { ReactElement } from 'react';
import { hydrateRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  FormProvider,
  seededIdFactory,
  useFieldValue,
  useFormatMessage,
  useWizard,
} from '@azx-pbc/axiom-react';
import type { AccessOverlay, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { RenderedForm } from '@azx-pbc/axiom-web';

/**
 * Full SSR `renderToString` + `hydrateRoot` round-trip proof over `<RenderedForm>`.
 *
 * Verifies that a compiled multi-control, multi-step wizard form (`text`, `decimal`, `select`,
 * `date`, `checkbox`, repeating `records`, and `useWizard(initialStepId)`) server-renders and
 * hydrates in React 19 with zero `onRecoverableError` callbacks and zero `console.error`
 * hydration warnings, then accepts live edits and wizard navigation after hydration.
 */

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

const OPEN_OVERLAY: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_write',
  rules: [],
};

function buildWizardInspectionSchema(): CompiledSchema {
  const document = {
    schemaId: 'ssr_wizard_inspection',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      {
        fieldId: 'f_site_name',
        primitive: 'string',
        control: 'text',
        labelKey: 'field.site_name',
        required: true,
        requiredMessageKey: 'required.site_name',
      },
      {
        fieldId: 'f_pressure',
        primitive: 'decimal',
        control: 'decimal',
        labelKey: 'field.pressure',
      },
      {
        fieldId: 'f_region',
        primitive: 'string',
        control: 'select',
        labelKey: 'field.region',
        options: [
          { code: 'north', labelKey: 'option.north' },
          { code: 'south', labelKey: 'option.south' },
          { code: 'east', labelKey: 'option.east' },
        ],
      },
      {
        fieldId: 'f_inspection_date',
        primitive: 'date',
        control: 'date',
        labelKey: 'field.inspection_date',
      },
      {
        fieldId: 'f_safe_to_operate',
        primitive: 'boolean',
        control: 'checkbox',
        labelKey: 'field.safe_to_operate',
      },
      {
        fieldId: 'f_safety_checks',
        primitive: 'array',
        labelKey: 'field.safety_checks',
        rowKey: { mode: 'assigned' },
        fields: [
          {
            fieldId: 'f_check_item',
            primitive: 'string',
            control: 'text',
            labelKey: 'field.check_item',
          },
          {
            fieldId: 'f_check_passed',
            primitive: 'boolean',
            control: 'checkbox',
            labelKey: 'field.check_passed',
          },
        ],
      },
      {
        fieldId: 'f_equipment',
        primitive: 'array',
        labelKey: 'field.equipment',
        rowKey: { mode: 'assigned' },
        fields: [
          {
            fieldId: 'f_unit_code',
            primitive: 'string',
            control: 'text',
            labelKey: 'field.unit_code',
          },
          {
            fieldId: 'f_unit_hours',
            primitive: 'integer',
            control: 'integer',
            labelKey: 'field.unit_hours',
          },
        ],
      },
      {
        fieldId: 'f_summary_note',
        primitive: 'string',
        control: 'textarea',
        labelKey: 'field.summary_note',
      },
    ],
    layout: [
      {
        kind: 'wizard',
        children: [
          {
            kind: 'step',
            stepId: 'step_site',
            titleKey: 'step.site',
            columns: 1,
            children: [
              { kind: 'field', fieldId: 'f_site_name', colSpan: 1 },
              { kind: 'field', fieldId: 'f_pressure', colSpan: 1 },
              { kind: 'field', fieldId: 'f_region', colSpan: 1 },
              { kind: 'field', fieldId: 'f_inspection_date', colSpan: 1 },
              { kind: 'field', fieldId: 'f_safe_to_operate', colSpan: 1 },
              { kind: 'field', fieldId: 'f_safety_checks', colSpan: 1 },
            ],
          },
          {
            kind: 'step',
            stepId: 'step_equipment',
            titleKey: 'step.equipment',
            columns: 1,
            children: [{ kind: 'field', fieldId: 'f_equipment', colSpan: 1 }],
          },
          {
            kind: 'step',
            stepId: 'step_review',
            titleKey: 'step.review',
            columns: 1,
            children: [{ kind: 'field', fieldId: 'f_summary_note', colSpan: 1 }],
          },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_pressure_non_negative',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_pressure',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'rule.pressure_non_negative',
        expr: 'f_pressure >= 0',
      },
    ],
    messages: {
      'step.site': { en: 'Site Details' },
      'step.equipment': { en: 'Equipment Units' },
      'step.review': { en: 'Review Notes' },
      'field.site_name': { en: 'Site name' },
      'field.pressure': { en: 'Operating pressure (bar)' },
      'field.region': { en: 'Region' },
      'option.north': { en: 'North' },
      'option.south': { en: 'South' },
      'option.east': { en: 'East' },
      'field.inspection_date': { en: 'Inspection date' },
      'field.safe_to_operate': { en: 'Safe to operate' },
      'field.safety_checks': { en: 'Safety checklist' },
      'field.check_item': { en: 'Check item' },
      'field.check_passed': { en: 'Passed' },
      'field.equipment': { en: 'Equipment units' },
      'field.unit_code': { en: 'Unit code' },
      'field.unit_hours': { en: 'Operating hours' },
      'field.summary_note': { en: 'Summary note' },
      'required.site_name': { en: 'Site name is required.' },
      'rule.pressure_non_negative': { en: 'Pressure must be zero or greater.' },
    },
  };

  const result = compile(JSON.stringify(document), { target: 'client' });
  if (!result.ok) {
    throw new Error(
      `SSR wizard schema failed to compile: ${result.diagnostics
        .map((diag) => `${diag.code} ${diag.path} ${diag.detail}`)
        .join('\n')}`,
    );
  }
  return result.schema;
}

const WIZARD_SCHEMA = buildWizardInspectionSchema();

const INITIAL_VALUES: Readonly<Record<string, WireValue>> = {
  f_site_name: 'Station Alpha',
  f_pressure: '42.5',
  f_region: 'north',
  f_inspection_date: '2026-09-15',
  f_safe_to_operate: true,
  f_safety_checks: [{ f_check_item: 'Guardrails intact', f_check_passed: true }],
  f_equipment: [
    { f_unit_code: 'PUMP-A', f_unit_hours: 1200 },
    { f_unit_code: 'VALVE-B', f_unit_hours: 850 },
  ],
  f_summary_note: 'Initial walkthrough complete.',
};

function WizardNavFooter(): ReactElement {
  const wizard = useWizard();
  return (
    <div data-testid="wizard-nav" data-current-step={wizard.stepId ?? ''}>
      <button type="button" onClick={wizard.previous}>
        Previous step
      </button>
      <button type="button" disabled={!wizard.canAdvance} onClick={wizard.next}>
        Next step
      </button>
    </div>
  );
}

function LiveStateReadout(): ReactElement {
  const siteName = useFieldValue('f_site_name');
  const pressure = useFieldValue('f_pressure');
  const region = useFieldValue('f_region');
  const safe = useFieldValue('f_safe_to_operate');
  return (
    <output
      data-testid="live-readout"
      data-site-name={siteName.kind === 'text' ? siteName.text : ''}
      data-pressure={pressure.kind === 'text' ? pressure.text : ''}
      data-region={region.kind === 'text' ? region.text : ''}
      data-safe={safe.kind === 'boolean' ? String(safe.value) : ''}
    />
  );
}

function TranslatedRenderedForm(): ReactElement {
  const translate = useFormatMessage('en');
  return <RenderedForm fields={WIZARD_SCHEMA.fields} translate={translate} locale="en" />;
}

function SsrWizardApp({ initialStepId }: { readonly initialStepId: string }): ReactElement {
  const [idFactory] = useState(() => seededIdFactory('ssr-wizard-roundtrip'));
  return (
    <FormProvider
      compiled={WIZARD_SCHEMA}
      initialValues={INITIAL_VALUES}
      overlay={OPEN_OVERLAY}
      showErrors="always"
      idFactory={idFactory}
      idPrefix="ssr"
      initialStepId={initialStepId}
    >
      <WizardNavFooter />
      <TranslatedRenderedForm />
      <LiveStateReadout />
    </FormProvider>
  );
}

const activeRoots: Root[] = [];

afterEach(() => {
  for (const root of activeRoots.splice(0)) {
    act(() => {
      root.unmount();
    });
  }
  document.body.replaceChildren();
});

function hydrateElement(element: ReactElement): {
  readonly container: HTMLElement;
  readonly html: string;
  readonly onRecoverableError: ReturnType<typeof vi.fn>;
  readonly consoleError: ReturnType<typeof vi.spyOn>;
} {
  const consoleError = vi.spyOn(console, 'error');
  const html = renderToString(element);
  const container = document.createElement('div');
  document.body.append(container);
  container.innerHTML = html;

  const onRecoverableError = vi.fn();

  let root: Root | undefined;
  act(() => {
    root = hydrateRoot(container, element, { onRecoverableError });
  });
  if (root === undefined) {
    throw new Error('hydrateRoot returned no root');
  }
  activeRoots.push(root);
  return { container, html, onRecoverableError, consoleError };
}

describe('full SSR renderToString and hydrateRoot round-trip', () => {
  it('hydrates step 1 with zero warnings and accepts live edits and wizard navigation', () => {
    const { container, html, onRecoverableError, consoleError } = hydrateElement(
      <SsrWizardApp initialStepId="step_site" />,
    );

    // Server HTML included step 1, its initial scalar values, and its repeating records control.
    expect(html).toContain('data-step="step_site"');
    expect(html).toContain('Station Alpha');
    expect(html).toContain('Guardrails intact');

    // Clean hydration: zero recoverable errors and zero console.error warnings.
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();

    // Perform interactive user edits on text, decimal, select, and checkbox controls.
    const siteInput = container.querySelector<HTMLInputElement>('#ssr-f_site_name');
    const pressureInput = container.querySelector<HTMLInputElement>('#ssr-f_pressure');
    const regionSelect = container.querySelector<HTMLSelectElement>('#ssr-f_region');
    const safeCheckbox = container.querySelector<HTMLInputElement>('#ssr-f_safe_to_operate');
    if (
      siteInput === null ||
      pressureInput === null ||
      regionSelect === null ||
      safeCheckbox === null
    ) {
      throw new Error('missing expected step 1 controls after hydration');
    }

    act(() => {
      fireEvent.change(siteInput, { target: { value: 'Station Bravo' } });
      fireEvent.change(pressureInput, { target: { value: '88.75' } });
      fireEvent.blur(pressureInput);
      fireEvent.change(regionSelect, { target: { value: 'east' } });
      fireEvent.click(safeCheckbox);
    });

    const readout = container.querySelector('[data-testid="live-readout"]');
    expect(readout?.getAttribute('data-site-name')).toBe('Station Bravo');
    expect(readout?.getAttribute('data-pressure')).toBe('88.75');
    expect(readout?.getAttribute('data-region')).toBe('east');
    expect(readout?.getAttribute('data-safe')).toBe('false');

    // Advance the wizard to step 2 (repeating equipment rows).
    const nextButton = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent === 'Next step',
    );
    if (nextButton === undefined) throw new Error('missing Next step button');
    act(() => {
      fireEvent.click(nextButton);
    });

    expect(container.querySelector('[data-step="step_equipment"]')).not.toBeNull();
    expect(
      container.querySelector('[data-testid="wizard-nav"]')?.getAttribute('data-current-step'),
    ).toBe('step_equipment');
    expect(container.querySelectorAll('[data-row]')).toHaveLength(2);

    // Add a repeating row after advancing into step 2.
    const addRowButton = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent === 'Add row',
    );
    if (addRowButton === undefined) throw new Error('missing Add row button on step 2');
    act(() => {
      fireEvent.click(addRowButton);
    });
    expect(container.querySelectorAll('[data-row]')).toHaveLength(3);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('hydrates with a non-default initialStepId and syncs the wizard cleanly with zero errors', () => {
    const { container, html, onRecoverableError, consoleError } = hydrateElement(
      <SsrWizardApp initialStepId="step_equipment" />,
    );

    // Server HTML agrees across both `<RenderedForm>` and sibling `useWizard()` on render 0,
    // with zero split-brain and zero post-hydration flash.
    expect(html).toContain('data-step="step_equipment"');
    expect(html).toContain('data-current-step="step_equipment"');
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();

    expect(container.querySelector('[data-step="step_equipment"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-row]')).toHaveLength(2);
    expect(container.innerHTML).toContain('PUMP-A');
    expect(container.innerHTML).toContain('VALVE-B');

    // Navigate forward to step 3 and backward to step 1 after mid-wizard hydration.
    const nextButton = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent === 'Next step',
    );
    const prevButton = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent === 'Previous step',
    );
    if (nextButton === undefined || prevButton === undefined) {
      throw new Error('missing wizard navigation buttons');
    }

    act(() => {
      fireEvent.click(nextButton);
    });
    expect(container.querySelector('[data-step="step_review"]')).not.toBeNull();

    act(() => {
      fireEvent.click(prevButton);
      fireEvent.click(prevButton);
    });
    expect(container.querySelector('[data-step="step_site"]')).not.toBeNull();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('ignores an undeclared initialStepId during SSR and hydration so navigation advances cleanly', () => {
    const { container, html, onRecoverableError, consoleError } = hydrateElement(
      <SsrWizardApp initialStepId="bogus" />,
    );

    // Both RenderedForm and the sibling useWizard() footer fall back to the first visible step.
    expect(html).toContain('data-step="step_site"');
    expect(html).toContain('data-current-step="step_site"');
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();

    expect(container.querySelector('[data-step="step_site"]')).not.toBeNull();
    expect(
      container.querySelector('[data-testid="wizard-nav"]')?.getAttribute('data-current-step'),
    ).toBe('step_site');

    // Clicking Next step advances cleanly to step 2 instead of sticking on the undeclared id.
    const nextButton = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent === 'Next step',
    );
    if (nextButton === undefined) throw new Error('missing Next step button');
    act(() => {
      fireEvent.click(nextButton);
    });
    expect(container.querySelector('[data-step="step_equipment"]')).not.toBeNull();
    expect(
      container.querySelector('[data-testid="wizard-nav"]')?.getAttribute('data-current-step'),
    ).toBe('step_equipment');
    expect(consoleError).not.toHaveBeenCalled();
  });
});
