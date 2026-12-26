// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createCancellationPort } from '@azx-pbc/axiom-runtime';
import type { LayoutNodeView } from '@azx-pbc/axiom-runtime';
import {
  FormErrorBoundary,
  FormProvider,
  PreviewFormProvider,
  getInputHints,
  renderErrorSummary,
  renderLayout,
  useBufferedInput,
  useField,
} from '@azx-pbc/axiom-react';
import type {
  FieldProps,
  FormErrorBoundaryProps,
  FormProviderProps,
  InputHintOptions,
  OptionRequest,
  PreviewFormProviderProps,
  RenderErrorInput,
  RenderErrorSummaryInput,
  RenderLayoutInput,
} from '@azx-pbc/axiom-react';
import { FormStore } from '../form-store.js';
import type {
  DraftSessionCandidateDelta,
  DraftSessionExplanation,
  DraftSessionReport,
} from '../session-engine.js';
import type { FormStoreOverrides, SessionMountInputs } from '../store/inputs.js';
import type { NumericSeparators } from '../store/parse-print.js';
import type { BufferedInputOptions } from '../useBufferedInput.js';
import { previewSource } from '../../../../test/support/preview-source.js';
import { HOOKS_SCHEMA, HOOKS_VALUES } from './hooks-fixture.js';

afterEach(cleanup);

function BufferedReadout({ options }: { readonly options: BufferedInputOptions }): ReactElement {
  const buffered = useBufferedInput('f_amount', { kind: 'decimal' }, undefined, options);
  const field = useField('f_name');
  return (
    <div>
      <span data-testid="buffered-text">{buffered.text}</span>
      <span data-testid="field-value">{String(field.value ?? '')}</span>
    </div>
  );
}

function AlwaysThrow(): ReactElement {
  throw new Error('render boom');
}

describe('exactOptionalPropertyTypes explicit-undefined parity on React public inputs', () => {
  it('accepts explicit undefined on every optional prop of FormProvider and PreviewFormProvider', () => {
    const formProps: FormProviderProps = {
      compiled: HOOKS_SCHEMA,
      initialValues: HOOKS_VALUES,
      overlay: undefined,
      access: undefined,
      idFactory: undefined,
      rowManifest: undefined,
      idPrefix: undefined,
      context: undefined,
      redacted: undefined,
      sessionWrites: undefined,
      env: undefined,
      showErrors: undefined,
      maskedDisplay: undefined,
      valueDisplay: undefined,
      onMissingArgument: undefined,
      optionSources: undefined,
      optionPageSize: undefined,
      projectTimeslot: undefined,
      cancellation: undefined,
      defer: undefined,
      handleRef: undefined,
      onPublish: undefined,
      onWriteProposed: undefined,
      initialStepId: undefined,
      renderError: undefined,
      children: undefined,
    };

    const { rerender } = render(
      <FormProvider {...formProps}>
        <BufferedReadout options={{ locale: undefined, separators: undefined }} />
      </FormProvider>,
    );
    expect(screen.getByTestId('buffered-text').textContent).toBe('2');
    expect(screen.getByTestId('field-value').textContent).toBe('Ada');

    rerender(
      <FormProvider {...formProps}>
        <BufferedReadout
          options={{
            locale: undefined,
            separators: { decimal: '.', group: ',', minimumGroupingDigits: undefined },
          }}
        />
      </FormProvider>,
    );
    expect(screen.getByTestId('buffered-text').textContent).toBe('2');

    cleanup();

    const preview = previewSource(HOOKS_SCHEMA);
    const previewProps: PreviewFormProviderProps = {
      preview,
      initialValues: HOOKS_VALUES,
      overlay: undefined,
      access: undefined,
      idFactory: undefined,
      rowManifest: undefined,
      idPrefix: undefined,
      context: undefined,
      redacted: undefined,
      sessionWrites: undefined,
      env: undefined,
      showErrors: undefined,
      maskedDisplay: undefined,
      valueDisplay: undefined,
      onMissingArgument: undefined,
      optionSources: undefined,
      optionPageSize: undefined,
      projectTimeslot: undefined,
      cancellation: undefined,
      defer: undefined,
      handleRef: undefined,
      onPublish: undefined,
      onWriteProposed: undefined,
      initialStepId: undefined,
      renderError: undefined,
      children: undefined,
    };

    render(
      <PreviewFormProvider {...previewProps}>
        <BufferedReadout options={{ locale: undefined, separators: undefined }} />
      </PreviewFormProvider>,
    );
    expect(screen.getByTestId('buffered-text').textContent).toBe('2');
    expect(screen.getByTestId('field-value').textContent).toBe('Ada');
  });

  it('accepts explicit undefined on FormStoreOverrides and SessionMountInputs', () => {
    const overrides: FormStoreOverrides = {
      context: undefined,
      overlay: undefined,
      access: undefined,
      redacted: undefined,
      sessionWrites: undefined,
      env: undefined,
    };
    const mount: SessionMountInputs = {
      initialValues: HOOKS_VALUES,
      idFactory: undefined,
      rowManifest: undefined,
      optionSources: undefined,
      cancellation: undefined,
      defer: undefined,
    };
    const store = new FormStore({ compiled: HOOKS_SCHEMA, ...mount, ...overrides }, 'eopt');
    expect(store.getFieldProps('f_name').value).toBe('Ada');
    store.configure(overrides);
    expect(store.getFieldProps('f_name').access).toBe('read_only');
  });

  it('accepts explicit undefined on FormErrorBoundaryProps.renderError and falls back to the default alert', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const boundaryProps: FormErrorBoundaryProps = {
        renderError: undefined,
        children: <AlwaysThrow />,
      };
      render(<FormErrorBoundary {...boundaryProps} />);
      expect(screen.getByRole('alert').textContent).toContain('render boom');
    } finally {
      consoleError.mockRestore();
    }
  });

  it('accepts explicit undefined on InputHintOptions.passwordPurpose and NumericSeparators.minimumGroupingDigits', () => {
    const options: InputHintOptions = { passwordPurpose: undefined };
    expect(getInputHints('password', options)).toBe(getInputHints('password'));
    expect(getInputHints('password', options).web.autoComplete).toBe('current-password');

    const separators: NumericSeparators = {
      decimal: ',',
      group: '.',
      minimumGroupingDigits: undefined,
    };
    expect(separators.decimal).toBe(',');
  });

  it('accepts explicit undefined on RenderErrorInput, RenderLayoutInput, RenderErrorSummaryInput.summaryId, and OptionRequest', () => {
    const errorInput: RenderErrorInput = {
      fieldId: undefined,
      targetId: undefined,
      stepId: undefined,
      message: 'Record level error',
    };
    const summaryInput: RenderErrorSummaryInput = {
      errors: [errorInput],
      fields: HOOKS_SCHEMA.fields,
      translate: (key) => key,
      idPrefix: 'form',
      summaryId: undefined,
    };
    const summary = renderErrorSummary(summaryInput);
    expect(summary).toEqual({
      kind: 'error_summary',
      nodeId: 'error_summary',
      items: [{ message: 'Record level error', targetId: 'error_summary' }],
    });

    const layout: readonly LayoutNodeView[] = [
      {
        kind: 'wizard',
        nodeId: 'w_1',
        visible: true,
        children: [
          {
            kind: 'step',
            nodeId: 's_1',
            stepId: 'step_1',
            titleKey: 'step.one',
            columns: 1,
            hideWhenEmpty: false,
            empty: false,
            visible: true,
            children: [
              { kind: 'field', nodeId: 'n_1', fieldId: 'f_name', colSpan: 1, visible: true },
            ],
          },
        ],
      },
    ];
    const layoutInput: RenderLayoutInput = {
      layout,
      fields: HOOKS_SCHEMA.fields,
      translate: (key) => key,
      stepId: undefined,
    };
    const nodes = renderLayout(layoutInput);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.kind).toBe('wizard');
    if (nodes[0]?.kind === 'wizard') {
      expect(nodes[0].currentStepId).toBeUndefined();
      expect(nodes[0].children).toHaveLength(1);
    }

    const signal = createCancellationPort().begin();
    const request: OptionRequest = {
      sourceId: 's_choice',
      fieldId: 'f_choice',
      rowKey: undefined,
      dependsOn: {},
      context: {},
      query: '',
      cursor: null,
      pageSize: 20,
      signal,
      abortSignal: undefined,
    };
    expect(request.rowKey).toBeUndefined();
    expect(request.abortSignal).toBeUndefined();
  });

  it('keeps RenderErrorSummaryInput.idPrefix required, FieldProps intact, and DraftSession never guards intact', () => {
    expectTypeOf<RenderErrorSummaryInput['idPrefix']>().toEqualTypeOf<string>();
    expectTypeOf<DraftSessionReport['behaviorHash']>().toEqualTypeOf<undefined>();
    expectTypeOf<DraftSessionReport['reportHash']>().toEqualTypeOf<undefined>();
    expectTypeOf<DraftSessionCandidateDelta['baseReportHash']>().toEqualTypeOf<undefined>();
    expectTypeOf<DraftSessionCandidateDelta['candidateReportHash']>().toEqualTypeOf<undefined>();
    expectTypeOf<DraftSessionExplanation['behaviorHash']>().toEqualTypeOf<undefined>();
    expectTypeOf<DraftSessionExplanation['reportHash']>().toEqualTypeOf<undefined>();
    expectTypeOf<FieldProps['rowKey']>().toEqualTypeOf<string | number | undefined>();

    // Ensure `DraftSession*` never guards still reject non-undefined strings under exactOptionalPropertyTypes.
    // @ts-expect-error DraftSessionReport forbids behaviorHash
    const badDraftReport: Partial<DraftSessionReport> = { behaviorHash: 'abc' };
    expect(badDraftReport).toBeDefined();
  });
});
