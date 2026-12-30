/**
 * `@azx-pbc/axiom-react`: Axiom's headless React bindings.
 *
 * The package renders nothing itself: a host mounts one provider and binds a control to each
 * field or row with `useField`, so the same code runs on React 19 Web and React Native 0.88.
 * There is no DOM, CSS or UI dependency here, and no compiler either, because the dependency
 * graph runs compiler -> runtime <- react.
 *
 * Two providers share one session implementation. `FormProvider` opens over a compiled artifact;
 * `PreviewFormProvider` opens over an opaque `PreviewFormSource`, which states the draft's
 * declarations, catalogue, chrome and engine without a `CompiledSchema` or either deployment
 * digest. Every hook below works under both.
 *
 * `useField`, `useFormState` and `useForm` each state two doors. The typed door takes the
 * artifact `@azx-pbc/axiom-builder`'s `defineDocument` returns, so the field ids, the row-key
 * requirement and the submit record type come from the document literal; it needs a compiled
 * artifact, so a preview session refuses it. The untyped door keeps its signature for a host
 * holding a runtime artifact or a draft that names no types.
 */
export { FormProvider } from './FormProvider.js';
export type { FormProviderProps } from './FormProvider.js';
export { PreviewFormProvider } from './PreviewFormProvider.js';
export type { PreviewFormProviderProps } from './PreviewFormProvider.js';
export type {
  PreviewCandidate,
  PreviewCandidateDelta,
  PreviewEngine,
  PreviewEngineConfig,
  PreviewFieldExplanation,
  PreviewFormSource,
  PreviewFormState,
  PreviewProposal,
  PreviewReportFacts,
} from './preview.js';
export type {
  SessionCandidate,
  SessionCandidateDelta,
  SessionExplanation,
  SessionFormState,
  SessionReport,
} from './session-engine.js';
export { FormErrorBoundary, renderErrorDetail } from './FormErrorBoundary.js';
export type { FormErrorBoundaryProps, FormRenderError } from './FormErrorBoundary.js';
export { useHasHostRenderError } from './render-error-context.js';
export { seededIdFactory } from './store/ids.js';
export { useField } from './useField.js';
export { useFieldVisible } from './useFieldVisible.js';
export { useFieldValue } from './render/field-value.js';
export type { FieldValue } from './render/field-value.js';
export { useFieldArray } from './useFieldArray.js';
export { useUnaddressedRowKeys } from './useUnaddressedRowKeys.js';
export type { UnaddressedRowKeys } from './useUnaddressedRowKeys.js';
export { useBufferedInput } from './useBufferedInput.js';
export { useAsyncOptions, DEFAULT_OPTION_PAGE_SIZE } from './useAsyncOptions.js';
export { useGate } from './useGate.js';
export { useLayout, useLayoutNode, useSection } from './useLayout.js';
export { fieldStepMap } from './store/layout.js';
export { useFieldStepMap } from './useFieldStepMap.js';
export { useRevealCoordinator } from './useRevealCoordinator.js';
export type {
  RevealCoordinator,
  RevealEntry,
  RevealPhase,
} from './store/reveal-coordinator.js';
export {
  InvalidTimeslotClockProjectionError,
  createFixedOffsetTimeslotProjector,
  formatTimeslotClockMinutes,
  useTimeslotClockProjector,
  usesTimeslotHour12,
  validateTimeslotClockProjection,
} from './timeslot-clock.js';
export type {
  TimeslotClockProjection,
  TimeslotClockProjector,
  ValidatedTimeslotClockProjection,
} from './timeslot-clock.js';
export { useClaimVerdictAnnouncement } from './useClaimVerdictAnnouncement.js';
export { useSessionPublish } from './useSessionPublish.js';
export { useWarnings } from './useWarnings.js';
export { deriveFormWarnings } from './store/warnings.js';
export type {
  FormWarning,
  GateFormWarning,
  ScreenFormWarning,
  ValidateFormWarning,
  WarningPresentation,
  WarningSeverity,
} from './store/warnings.js';
export type { WarningFormState } from './store/form-state-index.js';
export { ruleTargetFieldMapOf } from './rule-targets.js';
export { deriveIssueItems } from './render/issues.js';
export type { DerivedIssues, DeriveIssuesInput, IssueCopy } from './render/issues.js';
export { useFields, useFormFields, useIdPrefix, useSchema } from './render/schema.js';
export { freeNaturalKey, renderErrorSummary, renderLayout, renderRowName } from './render/nodes.js';
export {
  UNDECIDED_VALUE_TEXT,
  renderDisplayText,
  renderFieldText,
  renderValueText,
} from './render/value-text.js';
export type { ValueDisplay } from './render/value-text.js';
export type {
  RenderCalloutNode,
  RenderControlNode,
  RenderDividerNode,
  RenderErrorInput,
  RenderErrorItem,
  RenderErrorSummaryInput,
  RenderErrorSummaryNode,
  RenderGroupNode,
  RenderHeadingLevel,
  RenderHeadingNode,
  RenderLayoutInput,
  RenderNode,
  RenderReadout,
  RenderRecordsNode,
  RenderRecordNode,
  RenderSectionNode,
  RenderSopBlockNode,
  RenderStepNode,
  RenderSummaryCardNode,
  RenderTranslate,
  RenderWizardNode,
} from './render/nodes.js';
export { useWizard, useStep } from './useWizard.js';
// The reachability rule both renderers' reveal helpers move a wizard cursor with, stated once so a
// summary navigates the same way on a browser and on a device.
export { isReachableWizardStep } from './wizard-reachability.js';
export { useMessage, useFormatMessage, useDirection, useLocaleAttributes } from './useMessage.js';
export type { FormatMessageHookOptions, LocaleAttributes } from './useMessage.js';
export { formatValueFromDisplay, translateMessage } from './store/messages.js';
export { useForm, useFormHandle } from './useForm.js';
export { useFormRuleTargets } from './useFormRuleTargets.js';
export { useBindingAttempt } from './useBindingAttempt.js';
export type { BindingAttempt } from './useBindingAttempt.js';
export { useCaptureRequest } from './useCaptureRequest.js';
// The capture vocabulary Web and Native both bind their host doors to, so the request a control
// hands a host port and the controller that cancels it are stated once rather than per renderer.
export type {
  HostAbortController,
  HostAbortControllerResult,
  HostAbortSignal,
  HostCaptureRequest,
  HostMediaCaptureRequest,
} from './capture.js';
export { useFormState } from './useFormState.js';
export { useFormValueDisplay, useOptionalFormValueDisplay } from './useFormValueDisplay.js';
export { useWatch } from './useWatch.js';
export { getInputHints } from './hints.js';
export { fieldDescriptionId, fieldDomId, fieldErrorId } from './field-props.js';
export { errorKey } from './store/visibility.js';
export type {
  InputHintOptions,
  InputHints,
  NativeAutoCapitalize,
  NativeInputHints,
  NativeKeyboardType,
  NativeTextContentType,
  PasswordPurpose,
  WebInputHints,
  WebInputMode,
  WebInputType,
} from './hints.js';
export { AccessSourceError } from './store/inputs.js';
export type {
  FieldArray,
  FieldArrayControls,
  FieldArrayMutations,
  FieldArrayView,
  RowRef,
} from './store/array-bindings.js';
export type { BufferedInput, BufferedInputOptions } from './useBufferedInput.js';
export type {
  BufferedFormat,
  BufferRefusal,
  BufferRefusalReason,
  FormatContract,
  ParseOutcome,
} from './store/parse-print.js';
export type {
  AsyncOptionList,
  OptionBasis,
  OptionControls,
  OptionLoader,
  OptionPageSize,
  OptionPageState,
  OptionRequest,
  QueryDefer,
} from './store/option-pages.js';
export type { GateView } from './store/gates.js';
export type { LayoutSlice } from './store/layout.js';
export type {
  StepBlocker,
  StepState,
  StepStatus,
  Wizard,
  WizardProblem,
  WizardStep,
} from './useWizard.js';
export type {
  DeclaredMessageValue,
  FormatMessageValue,
  FormatValue,
  MessageArgument,
  MessageFormatOptions,
  MessageFormatter,
  MessageValueKind,
  MissingMessageArgumentDetails,
  MissingMessageArgumentHandler,
} from './store/messages.js';
export type { MaskedDisplay } from './store/derive.js';
export type {
  FormHandle,
  FormSummary,
  Proposal,
  PublishTrace,
  SessionPublish,
  SessionWriteSnapshot,
  SubmitOptions,
  WriteProposal,
} from './form-store.js';
// A staged proposal the store refused is a host-visible outcome: a host branches on
// `PROPOSAL_SUPERSEDED` to show the newer change set instead of retrying the older one.
export type {
  PendingProposalSummary,
  ProposalRefusal,
  ProposalRefusalCode,
} from './store/proposals.js';
export type {
  AccessFieldError,
  CardinalityFieldError,
  FieldError,
  GateFieldError,
  InvalidValueFieldError,
  RequiredFieldError,
  RowKeyFieldError,
  RuleFieldError,
  ScreenFieldError,
} from './field-error.js';
export type {
  ArrayFieldIdsOf,
  BindingKeyOf,
  BindingRefOf,
  FieldBindingArgs,
  TypedFieldProps,
  TypedFormHandle,
  TypedFormSummary,
  TypedValueState,
} from './typed.js';
export { parseBindingKey } from './typed.js';
export type {
  FieldA11y,
  FieldComputation,
  FieldMessage,
  FieldProps,
} from './field-props.js';
// The row-identity vocabulary is the runtime's own, re-exported here so a host holding a
// `FormHandle` names the type of what `getRowIdentity()` answers without a second import. The
// umbrella's `export *` resolves both doors to this one declaration.
export type {
  ExportedRowIdentity,
  NaturalRowIdentity,
  SubmissionRowIdentity,
} from '@azx-pbc/axiom-runtime';
// The pre-override explanation vocabulary is the runtime's own, re-exported here so a host
// holding a `FormHandle` names what `explainField(..., { includePreOverrideDefaults: true })`
// answers without a second import. The umbrella's `export *` resolves both doors to this one
// declaration.
export type {
  ExplainFieldOptions,
  PreOverrideDefaultBase,
  PreOverrideDefaultEvidence,
} from '@azx-pbc/axiom-runtime';
export type { ShowErrorsPolicy } from './store/visibility.js';
