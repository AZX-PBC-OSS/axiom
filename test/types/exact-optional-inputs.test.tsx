import { describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import {
  compile,
  compileDataset,
  compileExpr,
  verifyPublishReadiness,
} from '@azx-pbc/axiom-compiler';
import type {
  CompileOptions,
  CsvDatasetDeclaration,
  ExpressionDeclarationsInput,
  PublishVerificationOptions,
} from '@azx-pbc/axiom-compiler';
import { createAuthoringStore, createEmptySchema } from '@azx-pbc/axiom-builder';
import type {
  AuthoringCommand,
  AuthoringStoreOptions,
  DispatchContext,
} from '@azx-pbc/axiom-builder';
import {
  createCancellationPort,
  createEngine,
  describeFormState,
  evaluate,
  evaluateSubmission,
} from '@azx-pbc/axiom-runtime';
import type {
  CapturedSignature,
  CompiledSchema,
  EngineConfig,
  EnginePorts,
  EvaluationEnv,
  EvaluationInput,
  FieldRef,
  FormStateOptions,
  StoredSignature,
  SubmissionAuthority,
  SubmissionTrust,
} from '@azx-pbc/axiom-runtime';
import {
  FormErrorBoundary,
  FormProvider,
  PreviewFormProvider,
  renderErrorSummary,
} from '@azx-pbc/axiom-react';
import type {
  BufferedInputOptions,
  FormErrorBoundaryProps,
  FormProviderProps,
  OptionRequest,
  PreviewFormProviderProps,
  RenderErrorInput,
} from '@azx-pbc/axiom-react';
import { captureMessages, Control, RenderedForm } from '@azx-pbc/axiom-web';
import type {
  BarcodeScanRequest,
  ControlComponents,
  HostActions,
  LayoutComponents,
  MediaCaptureRequest,
  PositionCaptureRequest,
  SignatureCaptureRequest,
  ThemeTokens,
} from '@azx-pbc/axiom-web';
import type {
  BarcodeScanRequest as NativeBarcodeScanRequest,
  ControlComponents as NativeControlComponents,
  HostActions as NativeHostActions,
  LayoutComponents as NativeLayoutComponents,
  MediaCaptureRequest as NativeMediaCaptureRequest,
  NativeThemeOverrides,
  PositionCaptureRequest as NativePositionCaptureRequest,
  SignatureCaptureRequest as NativeSignatureCaptureRequest,
} from '@azx-pbc/axiom-native';
import {
  ConditionEditor,
  defaultConditionDraft,
  defaultRuleTemplateDraft,
  defaultValidationDraft,
  ReferencePicker,
  RuleBuilder,
  RuleList,
  RuleMessageEditor,
  ValidationEditor,
} from '@azx-pbc/axiom-form-builder';
import type {
  ConditionEditorProps,
  ReferableField,
  ReferencePickerProps,
  RuleBuilderProps,
  RuleContext,
  RuleField,
  RuleListProps,
  RuleMessageEditorProps,
  RuleTable,
  ValidationEditorProps,
} from '@azx-pbc/axiom-form-builder';
import { FormProvider as UmbrellaFormProvider, evaluate as umbrellaEvaluate } from '@azx-pbc/axiom';
import type {
  EvaluationEnv as UmbrellaEvaluationEnv,
  EvaluationInput as UmbrellaEvaluationInput,
  FieldRef as UmbrellaFieldRef,
  FormProviderProps as UmbrellaFormProviderProps,
  SubmissionAuthority as UmbrellaSubmissionAuthority,
} from '@azx-pbc/axiom';

/**
 * Cross-package consumer type gate under `exactOptionalPropertyTypes: true`.
 *
 * Imports exclusively through each published package's `exports` map across all eight workspace
 * packages and verifies that caller-supplied optional input members admit explicit `undefined`
 * values without requiring callers to assemble conditional spreads.
 */

function compiledMinimalSchema(): CompiledSchema {
  const result = compile(
    JSON.stringify({
      schemaId: 's_exact_optional',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text', labelKey: 'field.name' }],
      messages: { 'field.name': { en: 'Name' } },
    }),
  );
  if (!result.ok) {
    throw new Error(`schema did not compile: ${JSON.stringify(result.diagnostics)}`);
  }
  return result.schema;
}

describe('published consumer input types admit explicit undefined optionals', () => {
  it('accepts explicit undefined on @azx-pbc/axiom-runtime input shapes', () => {
    const compiled = compiledMinimalSchema();

    const ref: FieldRef = { fieldId: 'f_name', rowKey: undefined };
    const storedSig: StoredSignature = {
      coveredTargets: [ref],
      schemaVersion: 1,
      dataHash: 'a'.repeat(64),
    };
    const capturedSig: CapturedSignature = {
      ref: { fieldId: 'f_sig', rowKey: undefined },
      signature: storedSig,
    };
    const env: EvaluationEnv = {
      tier: undefined,
      accessVersion: undefined,
      recordDate: undefined,
      capabilities: undefined,
      lookup: undefined,
    };
    const input: EvaluationInput = {
      values: { f_name: 'Ada' },
      context: undefined,
      redacted: undefined,
      sessionWrites: undefined,
      overlay: undefined,
      access: undefined,
    };
    const authority: SubmissionAuthority = {
      context: undefined,
      redacted: undefined,
      sessionWrites: undefined,
      heldValues: undefined,
      lookup: undefined,
      overlay: undefined,
      access: undefined,
    };
    const trustVerified: SubmissionTrust = {
      kind: 'verified',
      signatures: [capturedSig],
    };
    const trustAccess: SubmissionTrust = {
      kind: 'access',
      entries: [{ fieldId: 'f_name', rowKey: undefined, access: 'read_write' }],
      signatures: undefined,
    };
    const ports: EnginePorts = {
      idFactory: undefined,
      observer: undefined,
      onListenerError: undefined,
      optionDomains: undefined,
    };
    const config: EngineConfig = {
      input,
      env: undefined,
      identity: undefined,
      ports,
    };
    const stateOptions: FormStateOptions = {
      identity: undefined,
      optionDomains: undefined,
    };

    const report = evaluate(compiled, input, env);
    const formState = describeFormState(compiled, input, env, stateOptions);
    const engine = createEngine(compiled, config);
    const submission = evaluateSubmission(
      compiled,
      { values: { f_name: 'Ada' } },
      { tier: undefined, recordDate: undefined },
      authority,
      trustAccess,
      stateOptions,
    );

    expect(report.status).toBe('PASS');
    expect(formState.verdict).toBe('SUBMIT');
    expect(engine.getFormState().verdict).toBe('SUBMIT');
    expect(submission.outcome).toBe('evaluated');
    expect([storedSig, trustVerified]).toHaveLength(2);
  });

  it('accepts explicit undefined on @azx-pbc/axiom-compiler input shapes', () => {
    const declarations: ExpressionDeclarationsInput = {
      fields: [
        {
          fieldId: 'f_name',
          primitive: 'string',
          control: undefined,
          labelKey: undefined,
          descriptionKey: undefined,
          placeholderKey: undefined,
          options: undefined,
          optionSource: undefined,
          items: undefined,
          fields: undefined,
          rowKey: undefined,
          minItems: undefined,
          maxItems: undefined,
          maxScale: undefined,
          maxScaleMessageKey: undefined,
          rowsFrom: undefined,
          rowsFromSource: undefined,
          accept: undefined,
          minBytes: undefined,
          maxBytes: undefined,
          minimum: undefined,
          maximum: undefined,
          step: undefined,
          annotations: undefined,
          onHide: undefined,
          covers: undefined,
        },
      ],
      context: {
        roots: [
          {
            path: 'tenant',
            primitive: 'string',
            nullability: undefined,
            currency: undefined,
            scale: undefined,
            units: undefined,
            unit: undefined,
            items: undefined,
          },
        ],
      },
      datasets: [
        {
          tableId: 't_codes',
          kind: 'lookup',
          binding: 'behavior',
          hitPolicy: undefined,
          columns: [
            {
              columnId: 'code',
              primitive: 'string',
              role: 'key',
              units: undefined,
              scale: undefined,
            },
          ],
        },
      ],
      schemaVersion: undefined,
    };

    const exprResult = compileExpr('f_name == "Ada"', declarations, {
      allowRegex: undefined,
      expectedType: undefined,
    });
    expect(exprResult.ok).toBe(true);

    const compileOptions: CompileOptions = {
      target: undefined,
      datasets: undefined,
      allowRegex: undefined,
      producerVersion: undefined,
      capabilities: {
        primitives: undefined,
        controls: undefined,
        allowOptionSources: undefined,
        allowDatasets: undefined,
      },
    };
    const compiled = compile(
      JSON.stringify({
        schemaId: 's_opts',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_a', primitive: 'string', control: 'text', labelKey: 'field.a' }],
        messages: { 'field.a': { en: 'A' } },
      }),
      compileOptions,
    );
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;

    const csvDecl: CsvDatasetDeclaration = {
      tableId: 't_csv',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      collectLimit: undefined,
      effectiveFrom: undefined,
      effectiveTo: undefined,
      columns: [
        { columnId: 'k', primitive: 'string', role: 'key', units: undefined, scale: undefined },
        { columnId: 'v', primitive: 'string', role: 'output', units: undefined, scale: undefined },
      ],
    };
    const csvResult = compileDataset({
      format: 'csv',
      text: 'rowId,k,v\nr1,a,b\n',
      declaration: csvDecl,
    });
    expect(csvResult.ok).toBe(true);

    const verifyOptions: PublishVerificationOptions = {
      suites: undefined,
      datasets: undefined,
      environment: {
        tier: undefined,
        recordDate: undefined,
        capabilities: undefined,
      },
    };
    const verified = verifyPublishReadiness(compiled.schema, verifyOptions);
    expect(verified.behaviorHash).toBeTruthy();
  });

  it('accepts explicit undefined on @azx-pbc/axiom-builder input shapes', () => {
    const initial = createEmptySchema({
      schemaId: 's_builder_opt',
      defaultLocale: 'en',
      locales: undefined,
      schemaVersion: undefined,
    });
    const storeOptions: AuthoringStoreOptions = {
      published: undefined,
    };
    const store = createAuthoringStore(initial, storeOptions);

    const context: DispatchContext = {
      actor: undefined,
      at: undefined,
    };
    const addField: AuthoringCommand = {
      kind: 'addField',
      field: {
        fieldId: 'f_note',
        primitive: 'string',
        control: 'text',
        label: 'Note',
        items: undefined,
        currency: undefined,
        scale: undefined,
        units: undefined,
        unit: undefined,
        step: undefined,
        minimum: undefined,
        maximum: undefined,
        minimumMessage: undefined,
        maximumMessage: undefined,
        members: undefined,
      },
    };
    const outcome = store.dispatch(addField, context);
    expect(outcome.ok).toBe(true);
  });

  it('accepts explicit undefined on @azx-pbc/axiom-react input shapes', () => {
    const compiled = compiledMinimalSchema();

    const providerProps: FormProviderProps = {
      compiled,
      initialValues: {},
      context: undefined,
      env: undefined,
      redacted: undefined,
      sessionWrites: undefined,
      rowManifest: undefined,
      overlay: undefined,
      access: undefined,
      idPrefix: undefined,
      idFactory: undefined,
      optionSources: undefined,
      optionPageSize: undefined,
      projectTimeslot: undefined,
      cancellation: undefined,
      defer: undefined,
      handleRef: undefined,
      showErrors: undefined,
      maskedDisplay: undefined,
      valueDisplay: undefined,
      onMissingArgument: undefined,
      onPublish: undefined,
      renderError: undefined,
      children: null,
    };
    const boundaryProps: FormErrorBoundaryProps = {
      renderError: undefined,
      children: null,
    };
    const bufferedOptions: BufferedInputOptions = {
      locale: undefined,
      separators: undefined,
    };
    const errorInput: RenderErrorInput = {
      fieldId: undefined,
      targetId: undefined,
      stepId: undefined,
      message: 'Required',
    };
    const optionRequest: OptionRequest = {
      fieldId: 'f_name',
      sourceId: 'src_1',
      rowKey: undefined,
      query: '',
      cursor: null,
      pageSize: 20,
      dependsOn: {},
      context: {},
      signal: createCancellationPort().begin(),
      abortSignal: undefined,
    };
    const previewProviderCheck = (props: PreviewFormProviderProps): ReactElement => (
      <PreviewFormProvider {...props} />
    );

    const summary = renderErrorSummary({
      fields: compiled.fields,
      errors: [errorInput],
      translate: (key) => key,
      idPrefix: 'ax',
      summaryId: undefined,
    });
    expect(summary?.items).toHaveLength(1);
    expect([
      FormProvider,
      FormErrorBoundary,
      providerProps,
      boundaryProps,
      bufferedOptions,
      optionRequest,
      previewProviderCheck,
    ]).toHaveLength(7);
  });

  it('accepts explicit undefined on @azx-pbc/axiom-web and @azx-pbc/axiom-native input shapes', () => {
    const webMediaReq: MediaCaptureRequest = {
      label: undefined,
      accept: undefined,
      minBytes: undefined,
      maxBytes: undefined,
      rowKey: undefined,
      signal: undefined,
    };
    const webSigReq: SignatureCaptureRequest = {
      label: undefined,
      rowKey: undefined,
      signal: undefined,
    };
    const webBarcodeReq: BarcodeScanRequest = {
      label: undefined,
      rowKey: undefined,
      signal: undefined,
    };
    const webPosReq: PositionCaptureRequest = {
      label: undefined,
      rowKey: undefined,
      signal: undefined,
    };
    const webHostActions: HostActions = {
      captureSignature: undefined,
      captureMedia: undefined,
      mediaSrc: undefined,
      scanBarcode: undefined,
      capturePosition: undefined,
      nativeMultiSelect: undefined,
      nativeTimeslot: undefined,
    };
    const webThemeTokens: ThemeTokens = {
      '--ax-accent': undefined,
      '--ax-bg': undefined,
    };
    const webControlComponents: ControlComponents = {
      text: undefined,
    };
    const webLayoutComponents: LayoutComponents = {
      section: undefined,
    };

    const nativeMediaReq: NativeMediaCaptureRequest = {
      label: undefined,
      rowKey: undefined,
      accept: undefined,
      minBytes: undefined,
      maxBytes: undefined,
      signal: undefined,
    };
    const nativeSigReq: NativeSignatureCaptureRequest = {
      label: undefined,
      rowKey: undefined,
      signal: undefined,
    };
    const nativeBarcodeReq: NativeBarcodeScanRequest = {
      label: undefined,
      rowKey: undefined,
      signal: undefined,
    };
    const nativePosReq: NativePositionCaptureRequest = {
      label: undefined,
      rowKey: undefined,
      signal: undefined,
    };
    const nativeHostActions: NativeHostActions = {
      captureSignature: undefined,
      captureMedia: undefined,
      mediaSrc: undefined,
      scanBarcode: undefined,
      capturePosition: undefined,
    };
    const nativeThemeOverrides: NativeThemeOverrides = {
      color: { accent: undefined },
      space: { small: undefined },
      radius: undefined,
      size: undefined,
      text: undefined,
      weight: undefined,
    };
    const nativeControlComponents: NativeControlComponents = {
      text: undefined,
    };
    const nativeLayoutComponents: NativeLayoutComponents = {
      section: undefined,
    };

    const resolvedCapture = captureMessages('en', { cancel: undefined });
    expect(resolvedCapture.cancel).toBeTruthy();
    expect([
      Control,
      RenderedForm,
      webMediaReq,
      webSigReq,
      webBarcodeReq,
      webPosReq,
      webHostActions,
      webThemeTokens,
      webControlComponents,
      webLayoutComponents,
      nativeMediaReq,
      nativeSigReq,
      nativeBarcodeReq,
      nativePosReq,
      nativeHostActions,
      nativeThemeOverrides,
      nativeControlComponents,
      nativeLayoutComponents,
    ]).toHaveLength(18);
  });

  it('accepts explicit undefined on @azx-pbc/axiom-form-builder descriptors and label overrides', () => {
    const referable: ReferableField = {
      fieldId: 'f_name',
      label: 'Name',
      pageId: undefined,
      pageLabel: undefined,
      sectionId: undefined,
      sectionLabel: undefined,
    };
    const ruleField: RuleField = {
      ...referable,
      primitive: 'string',
      currency: undefined,
      scale: undefined,
      itemPrimitive: undefined,
      columns: undefined,
      optionCodes: undefined,
      deprecated: undefined,
    };
    const ruleTable: RuleTable = {
      tableId: 't_1',
      label: 'Rates',
      kind: 'lookup',
      binding: 'behavior',
      hitPolicy: undefined,
      columns: undefined,
    };
    const ruleContext: RuleContext = {
      fields: [ruleField],
      tables: [ruleTable],
      sections: undefined,
      pathPrefix: undefined,
    };

    const conditionProps: ConditionEditorProps = {
      context: ruleContext,
      value: defaultConditionDraft(ruleContext),
      onChange: () => undefined,
      labels: { condition: undefined },
      validationLabels: { field: undefined },
      referencePickerLabels: { placeholder: undefined },
      disabled: undefined,
      className: undefined,
    };
    const validationProps: ValidationEditorProps = {
      context: ruleContext,
      value: defaultValidationDraft('f_name'),
      onChange: () => undefined,
      labels: { field: undefined },
      referencePickerLabels: { placeholder: undefined },
      disabled: undefined,
      className: undefined,
    };
    const pickerProps: ReferencePickerProps = {
      fields: [referable],
      tokenFields: undefined,
      onPick: () => undefined,
      labels: { placeholder: undefined },
      disabled: undefined,
      invalid: undefined,
      onBlur: undefined,
      autoFocus: undefined,
      id: undefined,
      className: undefined,
      maxResults: undefined,
    };
    const builderProps: RuleBuilderProps = {
      value: defaultRuleTemplateDraft('require', ruleContext),
      context: ruleContext,
      onChange: () => undefined,
      onCommit: undefined,
      labels: { template: undefined },
      validationLabels: { field: undefined },
      conditionLabels: { condition: undefined },
      sentenceLabels: { and: undefined },
      referencePickerLabels: { placeholder: undefined },
      disabled: undefined,
      id: undefined,
      className: undefined,
      messageKey: undefined,
      messageValue: undefined,
      onMessageChange: undefined,
    };
    const listProps: RuleListProps = {
      rules: [],
      context: ruleContext,
      statuses: undefined,
      messages: undefined,
      onEdit: undefined,
      onRemove: undefined,
      labels: { empty: undefined },
      sentenceLabels: { and: undefined },
      className: undefined,
    };
    const messageProps: RuleMessageEditorProps = {
      messageKey: 'rule.r_1',
      catalogue: { locales: ['en'], defaultLocale: 'en', messages: {} },
      onChange: () => undefined,
      labels: { copyFromDefault: undefined },
      className: undefined,
    };

    expect([
      ConditionEditor,
      ValidationEditor,
      ReferencePicker,
      RuleBuilder,
      RuleList,
      RuleMessageEditor,
      conditionProps,
      validationProps,
      pickerProps,
      builderProps,
      listProps,
      messageProps,
    ]).toHaveLength(12);
  });

  it('re-exports widened consumer input types through @azx-pbc/axiom', () => {
    const compiled = compiledMinimalSchema();
    const ref: UmbrellaFieldRef = { fieldId: 'f_name', rowKey: undefined };
    const env: UmbrellaEvaluationEnv = {
      tier: undefined,
      recordDate: undefined,
      capabilities: undefined,
      lookup: undefined,
    };
    const input: UmbrellaEvaluationInput = {
      values: { f_name: 'Ada' },
      context: undefined,
      redacted: [ref],
      sessionWrites: undefined,
      overlay: undefined,
      access: undefined,
    };
    const authority: UmbrellaSubmissionAuthority = {
      context: undefined,
      heldValues: undefined,
      lookup: undefined,
    };
    const providerProps: UmbrellaFormProviderProps = {
      compiled,
      initialValues: {},
      optionPageSize: undefined,
      idPrefix: undefined,
      children: null,
    };

    const report = umbrellaEvaluate(compiled, input, env);
    expect(report.status).toBe('PASS');
    expect([UmbrellaFormProvider, authority, providerProps]).toHaveLength(3);
  });
});
