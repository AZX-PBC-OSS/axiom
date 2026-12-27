import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from '@babel/parser';
import { describe, expect, expectTypeOf, it } from 'vitest';
import * as builderRoot from '@azx-pbc/axiom-builder';
import * as builderSourceDoor from '@azx-pbc/axiom-builder/source';
import type { SourceFormat, SourceProblem, SourceRead } from '@azx-pbc/axiom-builder/source';
import * as compilerRoot from '@azx-pbc/axiom-compiler';
import * as formBuilderRoot from '@azx-pbc/axiom-form-builder';
import * as axiomRoot from '@azx-pbc/axiom';
import type {
  BarcodeScanRequest as NativeBarcodeScanRequest,
  BufferParams as NativeBufferParams,
  createHostAbortController,
  ExtraBufferReason as NativeExtraBufferReason,
  HostAbortSignal as NativeHostAbortSignal,
  HostActions as NativeHostActions,
  HostCopy as NativeHostCopy,
  HostCopyLocale as NativeHostCopyLocale,
  HostPositionResult as NativeHostPositionResult,
  isTimeslotValue as nativeIsTimeslotValue,
  MediaCaptureRequest as NativeMediaCaptureRequest,
  NativeSizeClass as NativeRootSizeClass,
  NativeViewport,
  NativeViewportProviderProps,
  PositionCaptureRequest as NativePositionCaptureRequest,
  SignatureCaptureRequest as NativeSignatureCaptureRequest,
} from '@azx-pbc/axiom-native';
import * as nativeCopyDoor from '@azx-pbc/axiom-native/copy';
import * as nativeCopyAr from '@azx-pbc/axiom-native/copy/ar';
import * as nativeCopyDe from '@azx-pbc/axiom-native/copy/de';
import * as nativeCopyEn from '@azx-pbc/axiom-native/copy/en';
import * as nativeCopyEs from '@azx-pbc/axiom-native/copy/es';
import * as nativeCopyFr from '@azx-pbc/axiom-native/copy/fr';
import * as nativeCopyIt from '@azx-pbc/axiom-native/copy/it';
import * as nativeCopyPt from '@azx-pbc/axiom-native/copy/pt';
import * as nativeCopyRu from '@azx-pbc/axiom-native/copy/ru';
import * as nativeCopyZh from '@azx-pbc/axiom-native/copy/zh';
import * as nativeProjectionDoor from '@azx-pbc/axiom-native/projection';
import type { NativeSizeClass as NativeProjectionSizeClass } from '@azx-pbc/axiom-native/projection';
import * as reactRoot from '@azx-pbc/axiom-react';
import * as reactCopyDoor from '@azx-pbc/axiom-react/copy';
import * as reactCopyAr from '@azx-pbc/axiom-react/copy/ar';
import * as reactCopyDe from '@azx-pbc/axiom-react/copy/de';
import * as reactCopyEn from '@azx-pbc/axiom-react/copy/en';
import * as reactCopyEs from '@azx-pbc/axiom-react/copy/es';
import * as reactCopyFr from '@azx-pbc/axiom-react/copy/fr';
import * as reactCopyIt from '@azx-pbc/axiom-react/copy/it';
import * as reactCopyMechanics from '@azx-pbc/axiom-react/copy/mechanics';
import * as reactCopyPt from '@azx-pbc/axiom-react/copy/pt';
import * as reactCopyRu from '@azx-pbc/axiom-react/copy/ru';
import * as reactCopyZh from '@azx-pbc/axiom-react/copy/zh';
import type {
  ExportedRowIdentity as ReactExportedRowIdentity,
  ExplainFieldOptions as ReactExplainFieldOptions,
  FormHandle,
  FormWarning,
  HostAbortControllerResult,
  HostAbortSignal,
  NaturalRowIdentity as ReactNaturalRowIdentity,
  OptionBasis,
  OptionPageState,
  OptionRequest,
  PreOverrideDefaultBase as ReactPreOverrideDefaultBase,
  PreOverrideDefaultEvidence as ReactPreOverrideDefaultEvidence,
  SessionExplanation,
  SessionFormState,
  SessionPublish,
  SubmissionRowIdentity as ReactSubmissionRowIdentity,
  TypedFormHandle,
  WarningFormState,
  WarningPresentation,
} from '@azx-pbc/axiom-react';
import type {
  ExportedRowIdentity as UmbrellaExportedRowIdentity,
  ExplainFieldOptions as UmbrellaExplainFieldOptions,
  ExplainOptions as UmbrellaExplainOptions,
  NaturalRowIdentity as UmbrellaNaturalRowIdentity,
  OptionDomain as UmbrellaOptionDomain,
  OptionDomainEntry as UmbrellaOptionDomainEntry,
  OptionDomains as UmbrellaOptionDomains,
  OptionPage as UmbrellaOptionPage,
  OptionPageMeta as UmbrellaOptionPageMeta,
  PreOverrideDefaultBase as UmbrellaPreOverrideDefaultBase,
  PreOverrideDefaultEvidence as UmbrellaPreOverrideDefaultEvidence,
  SubmissionRowIdentity as UmbrellaSubmissionRowIdentity,
} from '@azx-pbc/axiom';
import * as webRoot from '@azx-pbc/axiom-web';
import * as webCopyDoor from '@azx-pbc/axiom-web/copy';
import * as webCopyAr from '@azx-pbc/axiom-web/copy/ar';
import * as webCopyDe from '@azx-pbc/axiom-web/copy/de';
import * as webCopyEn from '@azx-pbc/axiom-web/copy/en';
import * as webCopyEs from '@azx-pbc/axiom-web/copy/es';
import * as webCopyFr from '@azx-pbc/axiom-web/copy/fr';
import * as webCopyIt from '@azx-pbc/axiom-web/copy/it';
import * as webCopyPt from '@azx-pbc/axiom-web/copy/pt';
import * as webCopyRu from '@azx-pbc/axiom-web/copy/ru';
import * as webCopyZh from '@azx-pbc/axiom-web/copy/zh';
import type {
  BarcodeScanRequest,
  FormCopy,
  HostActions,
  HostPositionResult,
  MediaCaptureRequest,
  PositionCaptureRequest,
  SignatureCaptureRequest,
} from '@azx-pbc/axiom-web';
import * as compilerTesting from '@azx-pbc/axiom-compiler/testing';
import * as runtimeRoot from '@azx-pbc/axiom-runtime';
import type {
  ArtifactShape,
  Engine,
  ExportedRowIdentity,
  ExplainFieldOptions as RuntimeExplainFieldOptions,
  ExplainOptions as RuntimeExplainOptions,
  FormState as RuntimeFormState,
  NaturalRowIdentity,
  OptionDomain,
  OptionDomainEntry,
  OptionDomains,
  OptionItem,
  OptionPage as RuntimeOptionPage,
  OptionPageMeta as RuntimeOptionPageMeta,
  PreOverrideDefaultBase as RuntimePreOverrideDefaultBase,
  PreOverrideDefaultEvidence as RuntimePreOverrideDefaultEvidence,
  RuleExplanation as RuntimeRuleExplanation,
  SubmissionRowIdentity,
  TimeslotValue,
  Utf8DecodeOutcome,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type {
  ExplainFieldOptions as NarrowExplainFieldOptions,
  ExplainOptions as NarrowExplainOptions,
  PreOverrideDefaultBase as NarrowPreOverrideDefaultBase,
  PreOverrideDefaultEvidence as NarrowPreOverrideDefaultEvidence,
} from '@azx-pbc/axiom-runtime/evaluate';
import * as runtimeEvaluate from '@azx-pbc/axiom-runtime/evaluate';
import * as runtimeTesting from '@azx-pbc/axiom-runtime/testing';

/**
 * The non-host test surface has its own door, and a host door states no part of it.
 *
 * `@azx-pbc/axiom-runtime/testing` and `@azx-pbc/axiom-compiler/testing` publish the parity oracle,
 * the process-lifetime counters and the compiler's message-slot walk. None of them is a host API:
 * their shape follows this repository's own gates and benches, so they carry no compatibility
 * guarantee and must not reach a device entry. `./evaluate` is the narrow door a Hermes host takes
 * to avoid the root graph, so a counter there is cost on the door chosen for cost.
 *
 * The compiler root's reviewed surface is an explicit allow-list: a new export is a deliberate
 * edit to this file, not a name that appears on the door unnoticed. The runtime doors are pinned
 * the same way in `test/runtime-entry-split.test.ts`; this table repeats the absence check because
 * a name moved from `./testing` back to the root must fail in both packages for the same reason.
 */

/** Names the source marks as a test oracle, a measurement hook or the compiler's own walk. */
const INSTRUMENTATION = [
  'MESSAGE_SLOTS',
  'artifactBehaviourDerivations',
  'artifactStaticDerivations',
  'availabilityConditionsEvaluated',
  'availabilityMapCopies',
  'blockerIdentityBuilds',
  'declarationDiagnostics',
  'deliveryIndexWalks',
  'evaluateAllNaive',
  'metaschemaValidations',
  'overlayRowRuleComparisons',
  'projectionWithheldComparisons',
  'restrictedCanonicalizations',
  'rowTemplateMemberWalks',
  'sealsPerformed',
  'wireValidations',
  'writerComparisons',
] as const;

/**
 * The authoring surfaces' door, reviewed as a closed set.
 *
 * A UI package is the easiest place for an accidental export to appear: a helper a panel needs,
 * a palette constant, a hook that only one component calls. Each one enlarges the surface a host
 * must treat as API, so the door is pinned by name.
 *
 * What is here is the authoring *surfaces*: the rule builder, the rule list, the condition and
 * validation editors, the reference picker, the token mapping a host stores in its expressions,
 * and the sentence and catalogue projections those surfaces render. What is deliberately absent
 * is the editor shell — there is no `FormBuilder`, `FormCanvas`, `FieldPalette` or
 * `FieldInspector`: a tray, a canvas and a selected-row rail are the host's own components over
 * the builder's store, because a host brings its own design system and this package refuses to
 * take one. `InspectorChange` and the validation drafts beside it are the vocabulary such a rail
 * speaks, not a component. The removal is proved by name here and by compile in
 * `test/packed-consumer.test.ts`.
 */
const FORM_BUILDER_EXPORTS = [
  'ConditionEditor',
  'DEFAULT_CONDITION_EDITOR_LABELS',
  'DEFAULT_REFERENCE_PICKER_LABELS',
  'DEFAULT_RULE_BUILDER_LABELS',
  'DEFAULT_RULE_LIST_LABELS',
  'DEFAULT_RULE_MESSAGE_LABELS',
  'DEFAULT_RULE_SENTENCE_LABELS',
  'DEFAULT_VALIDATION_EDITOR_LABELS',
  'RULE_TEMPLATES',
  'ReferencePicker',
  'RuleBuilder',
  'RuleList',
  'RuleMessageEditor',
  'ValidationEditor',
  'capabilityRuleId',
  'commandsForInspectorChange',
  'commandsForRule',
  'conditionExpression',
  'copyMessageFromDefault',
  'defaultConditionDraft',
  'defaultOperatorFor',
  'defaultRuleTemplateDraft',
  'defaultValidationDraft',
  'freshRuleId',
  'insertReferenceAtCaret',
  'insertTokenAtCaret',
  'messageRows',
  'missingMessageLocales',
  'readableRulesOf',
  'referenceIndex',
  'referenceTokenOf',
  'renameMessageKey',
  'resolveReferenceField',
  'resolveReferenceToken',
  'resolveTokensInSource',
  'ruleContextOf',
  'ruleSentence',
  'ruleTemplateMessageRequirement',
  'ruleTemplateNeedsMessage',
  'validationExpression',
  'withValidationField',
  'withValidationOperator',
] as const;

/**
 * The React host door, reviewed as a closed set.
 *
 * A host package is the easiest place for an accidental export to appear: a helper a hook
 * needs, a test seam, a constant one story uses. Each one enlarges the surface a host must
 * treat as API, so the door is pinned by name to values only: the provider, the hooks, the
 * render helpers and the vocabulary they speak. Types name no runtime member, so none is
 * listed. What is deliberately absent is the session itself: `FormSession`, `FormStore`,
 * `FormCandidate` and `useFormSession` stay module members, because the package map exposes
 * only this entry and a packed host reaches no deeper door. The tuple is the door as shipped,
 * so a name added to the entry is added here in the same change.
 */
const REACT_ROOT_EXPORTS = [
  'AccessSourceError',
  'DEFAULT_OPTION_PAGE_SIZE',
  'FormErrorBoundary',
  'FormProvider',
  'InvalidTimeslotClockProjectionError',
  'PreviewFormProvider',
  'UNDECIDED_VALUE_TEXT',
  'createFixedOffsetTimeslotProjector',
  'deriveFormWarnings',
  'deriveIssueItems',
  'errorKey',
  'fieldDescriptionId',
  'fieldDomId',
  'fieldErrorId',
  'fieldStepMap',
  'formatTimeslotClockMinutes',
  'formatValueFromDisplay',
  'freeNaturalKey',
  'getInputHints',
  'isReachableWizardStep',
  'parseBindingKey',
  'renderDisplayText',
  'renderErrorDetail',
  'renderErrorSummary',
  'renderFieldText',
  'renderLayout',
  'renderRowName',
  'renderValueText',
  'ruleTargetFieldMapOf',
  'seededIdFactory',
  'translateMessage',
  'useAsyncOptions',
  'useBindingAttempt',
  'useBufferedInput',
  'useCaptureRequest',
  'useClaimVerdictAnnouncement',
  'useDirection',
  'useField',
  'useFieldArray',
  'useFieldStepMap',
  'useFieldValue',
  'useFieldVisible',
  'useFields',
  'useForm',
  'useFormFields',
  'useFormHandle',
  'useFormRuleTargets',
  'useFormState',
  'useFormValueDisplay',
  'useFormatMessage',
  'useGate',
  'useHasHostRenderError',
  'useIdPrefix',
  'useLayout',
  'useLayoutNode',
  'useLocaleAttributes',
  'useMessage',
  'useOptionalFormValueDisplay',
  'useRevealCoordinator',
  'useSchema',
  'useSection',
  'useSessionPublish',
  'useStep',
  'useTimeslotClockProjector',
  'useUnaddressedRowKeys',
  'useWarnings',
  'useWatch',
  'useWizard',
  'usesTimeslotHour12',
  'validateTimeslotClockProjection',
] as const;

/**
 * The copy door, reviewed as a closed set.
 *
 * `@azx-pbc/axiom-react/copy` exists so a renderer states its nine-locale sentences once. Every
 * name on it is a compatibility surface a renderer binds to, so the door is pinned by name: a
 * helper that only the shared tables use stays a member of its module, and the package root keeps
 * stating no part of it (the root is loaded by every host, and the catalogue is not).
 */
const REACT_COPY_EXPORTS = [
  'COPY_LOCALES',
  'countForm',
  'countedText',
  'createMediaConstraint',
  'resolveCopyLocale',
  'sharedFormCopy',
  'signedTimeText',
] as const;

/** The locale-free half of the catalogue, reviewed as a closed set. */
const REACT_COPY_MECHANICS_EXPORTS = [
  'COPY_LOCALES',
  'countForm',
  'countedText',
  'percentageReasonOf',
  'quantityReasonOf',
  'resolveCopyLocale',
] as const;

/**
 * The one-language door, reviewed as a closed set.
 *
 * Three runtime names, no more: a host that imports one language receives its frozen sentence
 * table, its media constraint binder and its signature reading. A helper a sentence uses stays a
 * module member, so the door cannot grow a second way to state the same language.
 */
const REACT_LOCALE_COPY_EXPORTS = [
  'createMediaConstraint',
  'sharedFormCopy',
  'signedTimeText',
] as const;

/** Each published per-locale door beside the language it states, in the manifest's order. */
const REACT_LOCALE_COPY_DOORS = [
  ['en', reactCopyEn],
  ['es', reactCopyEs],
  ['pt', reactCopyPt],
  ['fr', reactCopyFr],
  ['ar', reactCopyAr],
  ['de', reactCopyDe],
  ['it', reactCopyIt],
  ['ru', reactCopyRu],
  ['zh', reactCopyZh],
] as const;

/**
 * The web copy door, reviewed as a closed set.
 *
 * `./copy` is the aggregate a page that resolves its language at runtime takes: the locale list,
 * the context, and the dispatcher. The nine per-locale doors each state three runtime names and
 * no more, so a single-language host cannot reach a second way to spell its own catalogue.
 */
const WEB_COPY_EXPORTS = [
  'FORM_COPY_LOCALES',
  'FormCopyContext',
  'formCopy',
  'useFormCopy',
  'useHostCopy',
] as const;

const WEB_LOCALE_COPY_EXPORTS = ['countryNames', 'createFormCopy', 'formCopy'] as const;

/**
 * The React Native copy doors, reviewed as closed sets.
 *
 * `./copy` is the aggregate a host that resolves its language at runtime takes: the locale list,
 * the two contexts, the hooks and the dispatcher. Each per-locale door states one runtime name,
 * the catalogue for its own language, so a host cannot reach a second spelling of it.
 */
const NATIVE_LOCALE_COPY_EXPORTS = ['hostCopy'] as const;

/** Each published native per-locale copy door beside the language it states. */
const NATIVE_LOCALE_COPY_DOORS = [
  ['en', nativeCopyEn],
  ['es', nativeCopyEs],
  ['pt', nativeCopyPt],
  ['fr', nativeCopyFr],
  ['ar', nativeCopyAr],
  ['de', nativeCopyDe],
  ['it', nativeCopyIt],
  ['ru', nativeCopyRu],
  ['zh', nativeCopyZh],
] as const;

/** Each published web per-locale copy door beside the language it states. */
const WEB_LOCALE_COPY_DOORS = [
  ['en', webCopyEn],
  ['es', webCopyEs],
  ['pt', webCopyPt],
  ['fr', webCopyFr],
  ['ar', webCopyAr],
  ['de', webCopyDe],
  ['it', webCopyIt],
  ['ru', webCopyRu],
  ['zh', webCopyZh],
] as const;

/**
 * The web reference renderer's host door, reviewed as a closed set.
 *
 * Every published export on `@azx-pbc/axiom-web` is part of the host semver surface, so the door
 * is pinned by name just like the React, form-builder, compiler and runtime roots. Test-only
 * helpers such as `resetCaptureMemory` stay off this door.
 */
const WEB_ROOT_EXPORTS: readonly string[] = [
  'ALPHA2_COUNTRY_CODES',
  'CAPTURE_COPY_LOCALES',
  'CaptureRefusedError',
  'Control',
  'ControlComponentsContext',
  'ControlLabel',
  'DEFAULT_CAPTURE_MESSAGES',
  'DEFAULT_DIGIT_POLICY',
  'DIGIT_POLICIES',
  'DatePicker',
  'ERROR_SUMMARY_SUFFIX',
  'ErrorSummary',
  'FORM_COPY_LOCALES',
  'FormCopyContext',
  'HostActionsContext',
  'LOCALES',
  'LayoutComponentsContext',
  'LayoutTree',
  'LocaleContext',
  'MEDIA_BYTE_BASE',
  'MediaCapture',
  'RenderedForm',
  'ScheduleField',
  'SchedulePicker',
  'SignatureCapture',
  'THEME_ATTRIBUTES',
  'THEME_DENSITIES',
  'THEME_SCHEMES',
  'THEME_TOKEN_NAMES',
  'ThemeScope',
  'TimeSegments',
  'WizardCheckpoints',
  'applyBrandAccent',
  'applyTheme',
  'browserCapturePlatform',
  'browserDefer',
  'cameraCount',
  'captureKinds',
  'captureMessages',
  'civilDate',
  'civilKey',
  'classifyCaptureError',
  'clearTheme',
  'clockMinutes',
  'constraintsFor',
  'durationLabel',
  'elapsedText',
  'fileAccept',
  'forgetCaptureOutcome',
  'formCopy',
  'formatCivilDate',
  'formatDecimal',
  'formatMoney',
  'friendlyMediaType',
  'hasLiveSource',
  'humanSize',
  'isCanonicalMoneyText',
  'isCivilDateString',
  'isCurrencyCode',
  'isDecimalString',
  'isImageMedia',
  'isTimeslotValue',
  'kindNoun',
  'mediaBytes',
  'mediaDisplayLine',
  'mediaId',
  'mediaLine',
  'mediaMime',
  'mediaName',
  'rangeLabel',
  'rememberCaptureOutcome',
  'rememberedCaptureOutcome',
  'renderWebFormError',
  'requestDevice',
  'resolveLocale',
  'scheduleText',
  'slotOf',
  'stopStream',
  'timeLabel',
  'toArabicIndicDigits',
  'truncateMiddle',
  'useFormCopy',
  'useHostActions',
  'useHostCopy',
  'useIssueList',
  'useLocale',
  'useRevealTarget',
];

/**
 * The React Native renderer's host doors, reviewed as closed sets.
 *
 * The root door imports `react-native`, whose Flow entry cannot be evaluated directly in Node;
 * its emitted `dist/index.js` export specifiers are parsed through `@babel/parser`, while the
 * platform-free `./copy` and `./projection` doors are imported directly in Node.
 */
const NATIVE_ROOT_EXPORTS: readonly string[] = [
  'Control',
  'ControlComponentsContext',
  'ErrorSummary',
  'FormFocusProvider',
  'HOST_COPY_LOCALES',
  'HostActionsContext',
  'HostCopyContext',
  'InputChainContext',
  'LayoutComponentsContext',
  'LayoutTree',
  'LocaleContext',
  'NATIVE_BREAKPOINTS',
  'NATIVE_THEME_SCHEMES',
  'NativeConfigurator',
  'NativeThemeContext',
  'NativeThemeProvider',
  'NativeViewportContext',
  'NativeViewportProvider',
  'RenderedForm',
  'columnStyle',
  'controlA11yProps',
  'createHostAbortController',
  'createNativeTheme',
  'darkTheme',
  'declaresAlternatives',
  'effectiveColumns',
  'hostCopy',
  'isTimeslotValue',
  'nativeDefer',
  'renderNativeFormError',
  'sizeClassForWidth',
  'theme',
  'toNativeProps',
  'useConfirmationStage',
  'useControlComponents',
  'useFocusBinding',
  'useHostActions',
  'useHostCopy',
  'useInputChain',
  'useIssueList',
  'useLayoutComponents',
  'useLocale',
  'useNativeSizeClass',
  'useNativeTheme',
];

const NATIVE_COPY_EXPORTS: readonly string[] = [
  'HOST_COPY_LOCALES',
  'HostCopyContext',
  'LocaleContext',
  'hostCopy',
  'useHostCopy',
  'useLocale',
];

const NATIVE_PROJECTION_EXPORTS: readonly string[] = [
  'NATIVE_BREAKPOINTS',
  'columnStyle',
  'controlA11yProps',
  'effectiveColumns',
  'sizeClassForWidth',
  'toNativeProps',
];

/** Every named runtime export declared in one emitted ES module, sorted. */
function exportedNamesFromModule(relativePath: string): readonly string[] {
  const absolute = path.resolve(import.meta.dirname, '..', relativePath);
  const ast = parse(readFileSync(absolute, 'utf8'), { sourceType: 'module' });
  const names: string[] = [];
  for (const statement of ast.program.body) {
    if (statement.type !== 'ExportNamedDeclaration') continue;
    for (const specifier of statement.specifiers) {
      if (specifier.type === 'ExportSpecifier') {
        const exported = specifier.exported;
        names.push(exported.type === 'Identifier' ? exported.name : exported.value);
      }
    }
  }
  return names.sort();
}

/** The compiler root door, reviewed as a closed set. */
const COMPILER_ROOT_EXPORTS = [
  'CHOOSER_CONTROLS',
  'CONTROLS_BY_PRIMITIVE',
  'DATASET_DIAGNOSTIC_CODES',
  'LAYOUT_KINDS',
  'LAYOUT_MEMBERS',
  'LAYOUT_TONES',
  'LOCALE_TAG_PATTERN',
  'OPTION_BOUND_CONTROLS',
  'SCHEMA_DIAGNOSTIC_CODES',
  'VALUE_BOUND_KIND_BY_PRIMITIVE',
  'canonicalLocale',
  'captureScenario',
  'checkSchema',
  'classifyArtifactDiff',
  'closedShapeErrors',
  'compile',
  'compileDataset',
  'compileDatasetInstallation',
  'compileDocument',
  'compileExpr',
  'compileInspected',
  'compileOverlay',
  'compileYaml',
  'controlsFor',
  'datasetDiagnosticRepair',
  'declaredRuleOrigins',
  'diffDatasets',
  'documentFormatOf',
  'exportScenarioCsv',
  'inspectSchemaDocument',
  'inspectYamlDocument',
  'isEmptyDraftFields',
  'isLocaleTag',
  'layoutShapeContext',
  'layoutShapeErrors',
  'mergeRevisionMigrations',
  'missingTranslations',
  'narrowCsvDatasetDeclaration',
  'optionCodeKindFor',
  'parseDocumentPath',
  'parseExpr',
  'parseScenarioCsv',
  'parseScenarioSuite',
  'printExpr',
  'projectJsonSchema',
  'publishReport',
  'readLayout',
  'requiresControl',
  'revisionRequirements',
  'runEmbeddedVectors',
  'runScenarioSuite',
  'schemaDiagnosticRepair',
  'verifyPublishReadiness',
] as const;

/** The compiler's non-host door, reviewed as a closed set. */
const COMPILER_TESTING_EXPORTS = [
  'MESSAGE_SLOTS',
  'builtinArity',
  'declarationDiagnostics',
  'metaschemaValidations',
  'writerComparisons',
] as const;

/** The runtime's non-host door, reviewed as a closed set. */
const RUNTIME_TESTING_EXPORTS = [
  'BudgetExceededError',
  'artifactBehaviourDerivations',
  'artifactStaticDerivations',
  'availabilityConditionsEvaluated',
  'availabilityMapCopies',
  'blockerIdentityBuilds',
  'createEvaluationState',
  'deliveryIndexWalks',
  'evaluateAllNaive',
  'evaluateSuggestions',
  'evaluationInputOf',
  'evaluatorFor',
  'overlayRowRuleComparisons',
  'parsedAccessOf',
  'projectionWithheldComparisons',
  'readArtifactVersion',
  'restrictedCanonicalizations',
  'rowTemplateMemberWalks',
  'sealsPerformed',
  'wireValidations',
] as const;

/**
 * The `createController` option `useCaptureRequest` reads, instantiated at the native signal: the
 * exact shape a custom native control hands the published factory as.
 */
type NativeCaptureControllerOption = Parameters<
  typeof reactRoot.useCaptureRequest<NativeHostAbortSignal>
>[0]['createController'];

/** Every name `exported` states that `allowed` does not, sorted so a report reads as a list. */
function unexpectedNames(
  exported: readonly string[],
  allowed: readonly string[],
): readonly string[] {
  const permitted = new Set(allowed);
  return exported.filter((name) => !permitted.has(name)).sort();
}

/** The builder root door, reviewed as a closed set. */
const BUILDER_ROOT_EXPORTS = [
  'AUTHORING_REFUSAL_CODES',
  'AUTHORING_REFUSAL_REPAIRS',
  'AuthoringError',
  'COMMAND_KINDS',
  'DATASET_COMMAND_KINDS',
  'DATASET_COMMAND_KIND_SET',
  'DATE_SPANS',
  'DefinitionError',
  'FIELD_PALETTE',
  'FORMAT_CHECKS',
  'HISTORY_LIMIT',
  'MAX_MEMBER_NESTING',
  'MAX_VISUAL_NESTING',
  'ORDERED_COMPARISONS',
  'PRESENCE_CHECKS',
  'TEXT_MATCH_OPERATORS',
  'admitsLocale',
  'authoredField',
  'authoredFields',
  'authoringRefusal',
  'buildDocument',
  'checkDatasetPin',
  'compilePreview',
  'createAuthoringStore',
  'createDatasetStore',
  'createDatasetTable',
  'createEmptySchema',
  'datasetDigest',
  'datasetPinChecks',
  'declaredEvidenceRepairs',
  'defineDocument',
  'diagnosticCardField',
  'diffAgainstCompiled',
  'diffAgainstPublished',
  'documentIndex',
  'documentTextLocale',
  'duplicateDocument',
  'emitVisual',
  'evidenceSummary',
  'exportMissingTranslations',
  'fieldCards',
  'fieldDeclarationMessageKeys',
  'fieldMessageKey',
  'gateItemMessageKey',
  'importTranslations',
  'isTranslationGapDiagnostic',
  'layoutIndex',
  'messageCardFieldIds',
  'notCausalRepairs',
  'optionAvailabilityMessageKey',
  'optionMessageKey',
  'parseCommand',
  'parseDatasetCommand',
  'parseVisual',
  'partitionDiagnostics',
  'projectRule',
  'publishDataset',
  'readDatasetDocument',
  'readDocument',
  'referencesOf',
  'representVisual',
  'reviewDocument',
  'ruleExpressionSlots',
  'ruleMessageKey',
  'screenReasonMessageKey',
  'serializeDocument',
  'suggestFieldId',
  'suggestionMessageKey',
  'titleMessageKey',
  'toVisual',
  'translationGaps',
  'unattachedDiagnostics',
  'visualSource',
] as const;

describe('the runtime explanation door types', () => {
  it('states the pre-override evidence contract on the root, ./evaluate and the umbrella', () => {
    expectTypeOf<RuntimeExplainOptions>().toEqualTypeOf<NarrowExplainOptions>();
    expectTypeOf<UmbrellaExplainOptions>().toEqualTypeOf<RuntimeExplainOptions>();
    expectTypeOf<RuntimeExplainFieldOptions>().toEqualTypeOf<NarrowExplainFieldOptions>();
    expectTypeOf<UmbrellaExplainFieldOptions>().toEqualTypeOf<RuntimeExplainFieldOptions>();
    expectTypeOf<ReactExplainFieldOptions>().toEqualTypeOf<RuntimeExplainFieldOptions>();
    expectTypeOf<RuntimePreOverrideDefaultBase>().toEqualTypeOf<ReactPreOverrideDefaultBase>();
    expectTypeOf<NarrowPreOverrideDefaultBase>().toEqualTypeOf<RuntimePreOverrideDefaultBase>();
    expectTypeOf<UmbrellaPreOverrideDefaultBase>().toEqualTypeOf<RuntimePreOverrideDefaultBase>();
    expectTypeOf<NarrowPreOverrideDefaultEvidence>().toEqualTypeOf<RuntimePreOverrideDefaultEvidence>();
    expectTypeOf<UmbrellaPreOverrideDefaultEvidence>().toEqualTypeOf<RuntimePreOverrideDefaultEvidence>();
    expectTypeOf<ReactPreOverrideDefaultEvidence>().toEqualTypeOf<RuntimePreOverrideDefaultEvidence>();
    // The evidence is explanation-only and optional: a caller that states no option reads it as
    // absent, and the rule explanation is the one surface that states it.
    expectTypeOf<RuntimeExplainOptions['includePreOverrideDefaults']>().toEqualTypeOf<
      boolean | undefined
    >();
    expectTypeOf<RuntimeRuleExplanation['preOverrideDefault']>().toEqualTypeOf<
      RuntimePreOverrideDefaultEvidence | undefined
    >();
  });
});

describe('the builder root door', () => {
  it('publishes exactly the reviewed builder exports and canonical key constructors', () => {
    expect(Object.keys(builderRoot).sort()).toEqual([...BUILDER_ROOT_EXPORTS]);
    expect(builderRoot.ruleMessageKey('r_check')).toBe('rule.r_check');
    expect(builderRoot.gateItemMessageKey('r_check', 'i_one')).toBe('gate.r_check.i_one');
  });

  it('planted extra export: a helper added to the builder door is reported by name', () => {
    expect(unexpectedNames([...BUILDER_ROOT_EXPORTS, 'slug'], BUILDER_ROOT_EXPORTS)).toEqual([
      'slug',
    ]);
  });
});

describe('the builder source door', () => {
  it('publishes the source admission reader and its types on ./source only', () => {
    expect(Object.keys(builderSourceDoor).sort()).toEqual(['readSourceDocument']);
    expectTypeOf<SourceFormat>().toEqualTypeOf<'json' | 'yaml'>();
    expectTypeOf<SourceRead>().toEqualTypeOf<
      | { readonly ok: true; readonly document: builderRoot.AuthoringDocument }
      | { readonly ok: false; readonly problems: readonly SourceProblem[] }
    >();
    expectTypeOf<Parameters<typeof builderSourceDoor.readSourceDocument>>().toEqualTypeOf<
      [text: string, format: SourceFormat]
    >();
    expectTypeOf<SourceProblem['line']>().toEqualTypeOf<number | undefined>();
  });
});

describe('the authoring surfaces door', () => {
  it('publishes the authoring surfaces and exactly the pieces they compose', () => {
    expect(Object.keys(formBuilderRoot).sort()).toEqual([...FORM_BUILDER_EXPORTS]);
  });

  it('planted extra export: a helper added to the door is reported by name', () => {
    expect(unexpectedNames([...FORM_BUILDER_EXPORTS, 'slug'], FORM_BUILDER_EXPORTS)).toEqual([
      'slug',
    ]);
  });
});

describe('the react host door', () => {
  it('publishes exactly the reviewed host exports', () => {
    expect(Object.keys(reactRoot).sort()).toEqual([...REACT_ROOT_EXPORTS]);
  });

  it('forwards the warning snapshot and headless projection through the host door', () => {
    expectTypeOf<FormHandle['getWarnings']>().toEqualTypeOf<() => readonly FormWarning[]>();
    expectTypeOf<TypedFormHandle<ArtifactShape>['getWarnings']>().toEqualTypeOf<
      FormHandle['getWarnings']
    >();
    // Both derived-state shapes a caller holds satisfy the structural warning input, so the
    // projection accepts them directly rather than through a cast.
    expectTypeOf<RuntimeFormState>().toExtend<WarningFormState>();
    expectTypeOf<SessionFormState>().toExtend<WarningFormState>();
    expectTypeOf<WarningPresentation>().toEqualTypeOf<{
      readonly ruleTargets: ReadonlyMap<string, string>;
    }>();
    expectTypeOf<ReturnType<typeof reactRoot.deriveFormWarnings>>().toEqualTypeOf<
      readonly FormWarning[]
    >();
    expectTypeOf<ReturnType<typeof reactRoot.ruleTargetFieldMapOf>>().toEqualTypeOf<
      ReadonlyMap<string, string>
    >();
  });

  it('forwards the publish snapshot through ordinary and typed handles', () => {
    expectTypeOf<FormHandle['getPublish']>().toEqualTypeOf<() => SessionPublish>();
    expectTypeOf<FormHandle['subscribePublish']>().toEqualTypeOf<
      (listener: () => void) => () => void
    >();
    expectTypeOf<TypedFormHandle<ArtifactShape>['getPublish']>().toEqualTypeOf<
      FormHandle['getPublish']
    >();
    expectTypeOf<TypedFormHandle<ArtifactShape>['subscribePublish']>().toEqualTypeOf<
      FormHandle['subscribePublish']
    >();
    expectTypeOf<ReturnType<typeof reactRoot.useSessionPublish>>().toEqualTypeOf<SessionPublish>();
  });

  it('forwards the explanation option through ordinary and typed handles', () => {
    // A handle forwards the explanation opt-in without a second import: the third argument is
    // the runtime's own options type, and the typed handle keeps the handle's signature.
    expectTypeOf<FormHandle['explainField']>().toEqualTypeOf<
      (
        fieldId: string,
        rowKey?: string | number,
        options?: RuntimeExplainFieldOptions,
      ) => SessionExplanation
    >();
    expectTypeOf<TypedFormHandle<ArtifactShape>['explainField']>().toEqualTypeOf<
      FormHandle['explainField']
    >();
  });

  it('publishes the host row-manifest and export-aligned row-identity types', () => {
    expectTypeOf<FormHandle['getRowManifest']>().toEqualTypeOf<
      (options?: {
        readonly writableOnly?: boolean | undefined;
      }) => Readonly<Record<string, readonly string[]>>
    >();
    expectTypeOf<Engine['rowManifest']>().toEqualTypeOf<
      (options?: {
        readonly writableOnly?: boolean | undefined;
      }) => Readonly<Record<string, readonly string[]>>
    >();
    expectTypeOf<FormHandle['getRowIdentity']>().toEqualTypeOf<
      (options?: { readonly writableOnly?: boolean | undefined }) => SubmissionRowIdentity
    >();
    expectTypeOf<TypedFormHandle<ArtifactShape>['getRowIdentity']>().toEqualTypeOf<
      FormHandle['getRowIdentity']
    >();
    expectTypeOf<Engine['rowIdentity']>().toEqualTypeOf<
      (options?: { readonly writableOnly?: boolean | undefined }) => SubmissionRowIdentity
    >();
    // The React door states the runtime's own row-identity vocabulary, so the umbrella's
    // `export *` resolves each name to one declaration rather than an ambiguous pair.
    expectTypeOf<ReactSubmissionRowIdentity>().toEqualTypeOf<SubmissionRowIdentity>();
    expectTypeOf<ReactNaturalRowIdentity>().toEqualTypeOf<NaturalRowIdentity>();
    expectTypeOf<ReactExportedRowIdentity>().toEqualTypeOf<ExportedRowIdentity>();
    // The umbrella re-exports both doors' identical declarations, so each name resolves once.
    expectTypeOf<UmbrellaSubmissionRowIdentity>().toEqualTypeOf<SubmissionRowIdentity>();
    expectTypeOf<UmbrellaNaturalRowIdentity>().toEqualTypeOf<NaturalRowIdentity>();
    expectTypeOf<UmbrellaExportedRowIdentity>().toEqualTypeOf<ExportedRowIdentity>();
  });

  it('planted extra export: a helper added to the door is reported by name', () => {
    expect(unexpectedNames([...REACT_ROOT_EXPORTS, 'slug'], REACT_ROOT_EXPORTS)).toEqual(['slug']);
  });
});

describe('the react copy door', () => {
  it('publishes exactly the reviewed copy exports', () => {
    expect(Object.keys(reactCopyDoor).sort()).toEqual([...REACT_COPY_EXPORTS]);
  });

  it('resolves the tags a renderer asks about, and refuses the ones it does not carry', () => {
    expect([...reactCopyDoor.COPY_LOCALES]).toEqual([
      'en',
      'es',
      'pt',
      'fr',
      'ar',
      'de',
      'it',
      'ru',
      'zh',
    ]);
    expect(reactCopyDoor.resolveCopyLocale('PT')).toBe('pt');
    expect(reactCopyDoor.resolveCopyLocale('es_MX')).toBe('es');
    expect(reactCopyDoor.resolveCopyLocale('  de  ')).toBe('de');
    expect(reactCopyDoor.resolveCopyLocale('ja')).toBeUndefined();
    expect(reactCopyDoor.resolveCopyLocale('')).toBeUndefined();
    expect(reactCopyDoor.resolveCopyLocale(undefined)).toBeUndefined();
    expect(reactCopyDoor.resolveCopyLocale(null as unknown as string)).toBeUndefined();
    expect(reactCopyDoor.resolveCopyLocale(42 as unknown as string)).toBeUndefined();
  });

  it('answers one frozen sentence table per locale', () => {
    for (const locale of reactCopyDoor.COPY_LOCALES) {
      const copy = reactCopyDoor.sharedFormCopy(locale);
      expect(Object.isFrozen(copy), `${locale} is frozen`).toBe(true);
      expect(reactCopyDoor.sharedFormCopy(locale), `${locale} is a singleton`).toBe(copy);
      expect(copy.required('Amount'), `${locale} states its own words`).not.toBe('');
    }
    expect(reactCopyDoor.sharedFormCopy('es').required('Amount')).not.toBe(
      reactCopyDoor.sharedFormCopy('en').required('Amount'),
    );
  });

  it('planted extra export: a helper added to the copy door is reported by name', () => {
    expect(unexpectedNames([...REACT_COPY_EXPORTS, 'slug'], REACT_COPY_EXPORTS)).toEqual(['slug']);
  });
});

describe('the react copy mechanics door', () => {
  it('publishes exactly the locale-free helpers, as the aggregate door does', () => {
    expect(Object.keys(reactCopyMechanics).sort()).toEqual([...REACT_COPY_MECHANICS_EXPORTS]);
    expect([...reactCopyMechanics.COPY_LOCALES]).toEqual([...reactCopyDoor.COPY_LOCALES]);
    // The two doors re-export one binding, so a count cannot be answered two ways.
    expect(reactCopyMechanics.countForm).toBe(reactCopyDoor.countForm);
    expect(reactCopyMechanics.countedText).toBe(reactCopyDoor.countedText);
    expect(reactCopyMechanics.resolveCopyLocale).toBe(reactCopyDoor.resolveCopyLocale);
  });

  it('resolves the same host tags as the aggregate door', () => {
    for (const tag of ['PT', 'es_MX', '  de  ', 'zh-Hant', 'ja', '']) {
      expect(reactCopyMechanics.resolveCopyLocale(tag), tag).toBe(
        reactCopyDoor.resolveCopyLocale(tag),
      );
    }
  });

  it('restates whole-number percentage and over-scale quantity refusals without altering other keys', () => {
    expect(reactCopyMechanics.percentageReasonOf('buffer.integer.digits')).toBe(
      'buffer.percentage.digits',
    );
    expect(reactCopyMechanics.percentageReasonOf('buffer.integer.no_point')).toBe(
      'buffer.percentage.no_point',
    );
    expect(reactCopyMechanics.percentageReasonOf('buffer.integer.not_safe')).toBe(
      'buffer.percentage.not_safe',
    );
    expect(reactCopyMechanics.percentageReasonOf('buffer.decimal.one_point')).toBe(
      'buffer.decimal.one_point',
    );
    expect(reactCopyMechanics.quantityReasonOf('buffer.money.scale_exceeded')).toBe(
      'buffer.quantity.scale_exceeded',
    );
    expect(reactCopyMechanics.quantityReasonOf('buffer.decimal.digits')).toBe(
      'buffer.decimal.digits',
    );
  });
});

describe('the react per-locale copy doors', () => {
  it.each(REACT_LOCALE_COPY_DOORS)(
    '%s publishes exactly the three copy members',
    (_locale, door) => {
      expect(Object.keys(door).sort()).toEqual([...REACT_LOCALE_COPY_EXPORTS]);
    },
  );

  // What each door states, and that it is the aggregate door's own frozen table, is held by
  // `test/a11y/copy-parity.test.ts`, where every catalogue's sentences are compared.
  it('planted extra export: a helper added to a locale door is reported by name', () => {
    expect(
      unexpectedNames([...REACT_LOCALE_COPY_EXPORTS, 'slug'], REACT_LOCALE_COPY_EXPORTS),
    ).toEqual(['slug']);
  });
});

describe('the web host door', () => {
  it('publishes exactly the reviewed host exports and excludes test-only helpers', () => {
    const exported = Object.keys(webRoot).sort();
    expect(exported).toEqual([...WEB_ROOT_EXPORTS]);
    expect(exported).not.toContain('resetCaptureMemory');
  });

  it('publishes one timeslot guard, by reference, across runtime, web, native and the umbrella', () => {
    expectTypeOf(runtimeRoot.isTimeslotValue).toEqualTypeOf<
      (value: unknown) => value is TimeslotValue
    >();
    expect(axiomRoot.isTimeslotValue).toBe(runtimeRoot.isTimeslotValue);
    expect(webRoot.isTimeslotValue).toBe(runtimeRoot.isTimeslotValue);
    expectTypeOf(webRoot.isTimeslotValue).toEqualTypeOf(runtimeRoot.isTimeslotValue);
    // The native root imports `react-native`, whose Flow entry cannot run here, so this suite
    // proves the type across that door and the mounted device lane proves the value.
    expectTypeOf<typeof nativeIsTimeslotValue>().toEqualTypeOf(runtimeRoot.isTimeslotValue);
  });

  it('planted extra export: a helper added to the door is reported by name', () => {
    expect(unexpectedNames([...WEB_ROOT_EXPORTS, 'resetCaptureMemory'], WEB_ROOT_EXPORTS)).toEqual([
      'resetCaptureMemory',
    ]);
  });

  it('publishes the capture and scan requests and optional host capabilities as types', () => {
    expectTypeOf<BarcodeScanRequest>().toEqualTypeOf<{
      readonly label?: string | undefined;
      readonly rowKey?: string | number | undefined;
      readonly signal?: AbortSignal | undefined;
    }>();
    expectTypeOf<SignatureCaptureRequest>().toEqualTypeOf<{
      readonly label?: string | undefined;
      readonly rowKey?: string | number | undefined;
      readonly signal?: AbortSignal | undefined;
    }>();
    expectTypeOf<PositionCaptureRequest>().toEqualTypeOf<{
      readonly label?: string | undefined;
      readonly rowKey?: string | number | undefined;
      readonly signal?: AbortSignal | undefined;
    }>();
    expectTypeOf<MediaCaptureRequest>().toEqualTypeOf<{
      readonly label?: string | undefined;
      readonly accept?: readonly string[] | undefined;
      readonly minBytes?: number | undefined;
      readonly maxBytes?: number | undefined;
      readonly rowKey?: string | number | undefined;
      readonly signal?: AbortSignal | undefined;
    }>();
    expectTypeOf<HostActions['scanBarcode']>().toEqualTypeOf<
      ((fieldId: string, request?: BarcodeScanRequest) => Promise<string | undefined>) | undefined
    >();
    expectTypeOf<HostActions['capturePosition']>().toEqualTypeOf<
      | ((fieldId: string, request?: PositionCaptureRequest) => Promise<HostPositionResult>)
      | undefined
    >();
  });
});

describe('the web copy doors', () => {
  it('publishes exactly the aggregate door’s five names', () => {
    expect(Object.keys(webCopyDoor).sort()).toEqual([...WEB_COPY_EXPORTS]);
    expect([...webCopyDoor.FORM_COPY_LOCALES]).toEqual([
      'en',
      'es',
      'pt',
      'fr',
      'ar',
      'de',
      'it',
      'ru',
      'zh',
    ]);
  });

  it.each(WEB_LOCALE_COPY_DOORS)('%s publishes exactly the three door names', (_locale, door) => {
    expect(Object.keys(door).sort()).toEqual([...WEB_LOCALE_COPY_EXPORTS]);
  });

  it('answers one catalogue per locale, the same object the aggregate door returns', () => {
    for (const [locale, door] of WEB_LOCALE_COPY_DOORS) {
      expect(door.formCopy(), locale).toBe(webCopyDoor.formCopy(locale));
      expect(door.formCopy(), `${locale} is a singleton`).toBe(door.formCopy());
    }
  });

  it('publishes the catalogue and composition types on every locale door', () => {
    type ExpectedOptions = {
      readonly countryNames?: Readonly<Record<string, string>>;
    };

    expectTypeOf<webCopyEn.FormCopy>().toEqualTypeOf<FormCopy>();
    expectTypeOf<webCopyEn.HostCopy>().toEqualTypeOf<FormCopy>();
    expectTypeOf<webCopyEn.FormCopyOptions>().toEqualTypeOf<ExpectedOptions>();
    expectTypeOf<webCopyEs.FormCopy>().toEqualTypeOf<FormCopy>();
    expectTypeOf<webCopyEs.HostCopy>().toEqualTypeOf<FormCopy>();
    expectTypeOf<webCopyEs.FormCopyOptions>().toEqualTypeOf<ExpectedOptions>();
    expectTypeOf<webCopyPt.FormCopy>().toEqualTypeOf<FormCopy>();
    expectTypeOf<webCopyPt.HostCopy>().toEqualTypeOf<FormCopy>();
    expectTypeOf<webCopyPt.FormCopyOptions>().toEqualTypeOf<ExpectedOptions>();
    expectTypeOf<webCopyFr.FormCopy>().toEqualTypeOf<FormCopy>();
    expectTypeOf<webCopyFr.HostCopy>().toEqualTypeOf<FormCopy>();
    expectTypeOf<webCopyFr.FormCopyOptions>().toEqualTypeOf<ExpectedOptions>();
    expectTypeOf<webCopyAr.FormCopy>().toEqualTypeOf<FormCopy>();
    expectTypeOf<webCopyAr.HostCopy>().toEqualTypeOf<FormCopy>();
    expectTypeOf<webCopyAr.FormCopyOptions>().toEqualTypeOf<ExpectedOptions>();
    expectTypeOf<webCopyDe.FormCopy>().toEqualTypeOf<FormCopy>();
    expectTypeOf<webCopyDe.HostCopy>().toEqualTypeOf<FormCopy>();
    expectTypeOf<webCopyDe.FormCopyOptions>().toEqualTypeOf<ExpectedOptions>();
    expectTypeOf<webCopyIt.FormCopy>().toEqualTypeOf<FormCopy>();
    expectTypeOf<webCopyIt.HostCopy>().toEqualTypeOf<FormCopy>();
    expectTypeOf<webCopyIt.FormCopyOptions>().toEqualTypeOf<ExpectedOptions>();
    expectTypeOf<webCopyRu.FormCopy>().toEqualTypeOf<FormCopy>();
    expectTypeOf<webCopyRu.HostCopy>().toEqualTypeOf<FormCopy>();
    expectTypeOf<webCopyRu.FormCopyOptions>().toEqualTypeOf<ExpectedOptions>();
    expectTypeOf<webCopyZh.FormCopy>().toEqualTypeOf<FormCopy>();
    expectTypeOf<webCopyZh.HostCopy>().toEqualTypeOf<FormCopy>();
    expectTypeOf<webCopyZh.FormCopyOptions>().toEqualTypeOf<ExpectedOptions>();
  });

  it('planted extra export: a helper added to a web copy door is reported by name', () => {
    expect(unexpectedNames([...WEB_COPY_EXPORTS, 'slug'], WEB_COPY_EXPORTS)).toEqual(['slug']);
    expect(unexpectedNames([...WEB_LOCALE_COPY_EXPORTS, 'slug'], WEB_LOCALE_COPY_EXPORTS)).toEqual([
      'slug',
    ]);
  });
});

describe('the native copy doors', () => {
  it.each(NATIVE_LOCALE_COPY_DOORS)(
    '%s publishes exactly the one runtime name',
    (_locale, door) => {
      expect(Object.keys(door).sort()).toEqual([...NATIVE_LOCALE_COPY_EXPORTS]);
    },
  );

  it('answers one catalogue per locale, the same object each spelling returns', () => {
    const projector = () => undefined;
    for (const [locale, door] of NATIVE_LOCALE_COPY_DOORS) {
      expect(door.hostCopy(), locale).toBe(nativeCopyDoor.hostCopy(locale));
      expect(door.hostCopy(), `${locale} is a singleton`).toBe(door.hostCopy());
      expect(door.hostCopy(projector), `${locale} projected`).toBe(
        nativeCopyDoor.hostCopy(locale, projector),
      );
    }
  });

  it('publishes the catalogue and its reason types on every locale door', () => {
    expectTypeOf<nativeCopyEn.HostCopy>().toEqualTypeOf<NativeHostCopy>();
    expectTypeOf<nativeCopyEs.HostCopy>().toEqualTypeOf<NativeHostCopy>();
    expectTypeOf<nativeCopyPt.HostCopy>().toEqualTypeOf<NativeHostCopy>();
    expectTypeOf<nativeCopyFr.HostCopy>().toEqualTypeOf<NativeHostCopy>();
    expectTypeOf<nativeCopyAr.HostCopy>().toEqualTypeOf<NativeHostCopy>();
    expectTypeOf<nativeCopyDe.HostCopy>().toEqualTypeOf<NativeHostCopy>();
    expectTypeOf<nativeCopyIt.HostCopy>().toEqualTypeOf<NativeHostCopy>();
    expectTypeOf<nativeCopyRu.HostCopy>().toEqualTypeOf<NativeHostCopy>();
    expectTypeOf<nativeCopyZh.HostCopy>().toEqualTypeOf<NativeHostCopy>();
    expectTypeOf<nativeCopyDe.BufferParams>().toEqualTypeOf<NativeBufferParams>();
    expectTypeOf<nativeCopyDe.ExtraBufferReason>().toEqualTypeOf<NativeExtraBufferReason>();
    expectTypeOf<nativeCopyDe.HostCopyLocale>().toEqualTypeOf<NativeHostCopyLocale>();
  });

  it('planted extra export: a helper added to a native copy door is reported by name', () => {
    expect(
      unexpectedNames([...NATIVE_LOCALE_COPY_EXPORTS, 'slug'], NATIVE_LOCALE_COPY_EXPORTS),
    ).toEqual(['slug']);
  });
});

describe('the native host doors', () => {
  it('publishes exactly the reviewed exports on root, ./copy, and ./projection', () => {
    const rootExported = exportedNamesFromModule('packages/native/dist/index.js');
    expect(rootExported).toEqual([...NATIVE_ROOT_EXPORTS]);
    expect(Object.keys(nativeCopyDoor).sort()).toEqual([...NATIVE_COPY_EXPORTS]);
    expect(Object.keys(nativeProjectionDoor).sort()).toEqual([...NATIVE_PROJECTION_EXPORTS]);
    for (const name of INSTRUMENTATION) {
      expect(rootExported).not.toContain(name);
    }
  });

  it('publishes the responsive layout types on root and ./projection', () => {
    expectTypeOf<NativeRootSizeClass>().toEqualTypeOf<NativeProjectionSizeClass>();
    expectTypeOf<NativeRootSizeClass>().toEqualTypeOf<'compact' | 'medium' | 'expanded'>();
    expectTypeOf<NativeViewport['width']>().toEqualTypeOf<number | undefined>();
    expectTypeOf<NativeViewport['sizeClass']>().toEqualTypeOf<NativeRootSizeClass | undefined>();
    expectTypeOf<NativeViewportProviderProps['width']>().toEqualTypeOf<number | undefined>();
    expectTypeOf<NativeViewportProviderProps['sizeClass']>().toEqualTypeOf<
      NativeRootSizeClass | undefined
    >();
  });

  it('publishes the capture requests and optional capabilities as types', () => {
    expectTypeOf<NativeBarcodeScanRequest>().toEqualTypeOf<{
      readonly label?: string | undefined;
      readonly rowKey?: string | number | undefined;
      readonly signal?: NativeHostAbortSignal | undefined;
    }>();
    expectTypeOf<NativeHostActions['scanBarcode']>().toEqualTypeOf<
      | ((fieldId: string, request?: NativeBarcodeScanRequest) => Promise<string | undefined>)
      | undefined
    >();
    expectTypeOf<NativePositionCaptureRequest>().toEqualTypeOf<{
      readonly label?: string | undefined;
      readonly rowKey?: string | number | undefined;
      readonly signal?: NativeHostAbortSignal | undefined;
    }>();
    expectTypeOf<NativeSignatureCaptureRequest>().toEqualTypeOf<{
      readonly label?: string | undefined;
      readonly rowKey?: string | number | undefined;
      readonly signal?: NativeHostAbortSignal | undefined;
    }>();
    expectTypeOf<NativeMediaCaptureRequest>().toEqualTypeOf<{
      readonly label?: string | undefined;
      readonly rowKey?: string | number | undefined;
      readonly accept?: readonly string[] | undefined;
      readonly minBytes?: number | undefined;
      readonly maxBytes?: number | undefined;
      readonly signal?: NativeHostAbortSignal | undefined;
    }>();
    expectTypeOf<NativeHostAbortSignal>().toEqualTypeOf<{
      readonly aborted: boolean;
      readonly reason?: unknown;
      addEventListener(
        type: 'abort',
        listener: () => void,
        options?: boolean | { readonly once?: boolean },
      ): void;
      removeEventListener(type: 'abort', listener: () => void, options?: boolean): void;
    }>();
    expectTypeOf<AbortSignal>().toExtend<NativeHostAbortSignal>();
    // The signal's shape is declared here because the renderer has no ambient host types; only
    // the type crosses the door, never a value under that name.
    expect(exportedNamesFromModule('packages/native/dist/index.js')).not.toContain(
      'HostAbortSignal',
    );
    expectTypeOf<NativeHostActions['capturePosition']>().toEqualTypeOf<
      | ((
          fieldId: string,
          request?: NativePositionCaptureRequest,
        ) => Promise<NativeHostPositionResult>)
      | undefined
    >();
  });

  it('publishes the capture controller factory useCaptureRequest reads', () => {
    // The factory is imported type-only because the root door imports `react-native`, which this
    // Node suite must not execute; the mounted device lane proves the value wiring.
    expectTypeOf<typeof createHostAbortController>().toEqualTypeOf<
      () => HostAbortControllerResult<NativeHostAbortSignal>
    >();
    expectTypeOf<NativeCaptureControllerOption>().toEqualTypeOf<typeof createHostAbortController>();
  });

  it('planted extra export: a helper added to the native door is reported by name', () => {
    expect(
      unexpectedNames([...NATIVE_ROOT_EXPORTS, 'internalHelper'], NATIVE_ROOT_EXPORTS),
    ).toEqual(['internalHelper']);
  });
});

describe('the option request and basis types', () => {
  it('states required frozen context records and keeps abortSignal as an optional alias', () => {
    expectTypeOf<Pick<OptionRequest, 'context'>>().toEqualTypeOf<{
      readonly context: Readonly<Record<string, WireValue>>;
    }>();
    expectTypeOf<Pick<OptionBasis, 'context'>>().toEqualTypeOf<{
      readonly context: Readonly<Record<string, WireValue>>;
    }>();
    expectTypeOf<OptionRequest['abortSignal']>().toEqualTypeOf<HostAbortSignal | undefined>();
    expectTypeOf<OptionBasis['signature']>().toEqualTypeOf<string>();
  });
});

describe('the UTF-8 decoder root type', () => {
  it('exports the result union decodeUtf8Strict returns', () => {
    expectTypeOf<Utf8DecodeOutcome>().toEqualTypeOf<
      { readonly ok: true; readonly text: string } | { readonly ok: false; readonly offset: number }
    >();
    expectTypeOf<typeof runtimeRoot.decodeUtf8Strict>().toEqualTypeOf<
      (bytes: Uint8Array) => Utf8DecodeOutcome
    >();
    expectTypeOf<
      ReturnType<typeof runtimeRoot.decodeUtf8Strict>
    >().toEqualTypeOf<Utf8DecodeOutcome>();
  });
});

describe('the option page metadata type', () => {
  it('is a canonical wire record shared by the runtime, umbrella and React surfaces', () => {
    expectTypeOf<RuntimeOptionPageMeta>().toEqualTypeOf<Readonly<Record<string, WireValue>>>();
    expectTypeOf<UmbrellaOptionPageMeta>().toEqualTypeOf<RuntimeOptionPageMeta>();
    expectTypeOf<RuntimeOptionPage['meta']>().toEqualTypeOf<RuntimeOptionPageMeta | undefined>();
    expectTypeOf<UmbrellaOptionPage['meta']>().toEqualTypeOf<RuntimeOptionPageMeta | undefined>();
    expectTypeOf<OptionPageState['meta']>().toEqualTypeOf<RuntimeOptionPageMeta | undefined>();

    const meta: RuntimeOptionPageMeta = {
      eventZone: 'Europe/Paris',
      nested: { days: [1, 2, { open: true }] },
    };
    expect(meta).toEqual({
      eventZone: 'Europe/Paris',
      nested: { days: [1, 2, { open: true }] },
    });

    const unknownValue: unknown = { payload: 1 };
    // @ts-expect-error an OptionPageMeta carries canonical wire values, never an unknown payload
    const refused: RuntimeOptionPageMeta = { payload: unknownValue };
    expect(refused).toBeDefined();
  });
});

describe('the option domain completeness types', () => {
  it('pins the entry union and page completeness across the runtime, umbrella and React surfaces', () => {
    expectTypeOf<OptionDomain>().toEqualTypeOf<{
      readonly items: readonly OptionItem[];
      readonly complete: boolean;
    }>();
    expectTypeOf<OptionDomainEntry>().toEqualTypeOf<readonly OptionItem[] | OptionDomain>();
    expectTypeOf<OptionDomains>().toEqualTypeOf<ReadonlyMap<string, OptionDomainEntry>>();
    expectTypeOf<UmbrellaOptionDomain>().toEqualTypeOf<OptionDomain>();
    expectTypeOf<UmbrellaOptionDomainEntry>().toEqualTypeOf<OptionDomainEntry>();
    expectTypeOf<UmbrellaOptionDomains>().toEqualTypeOf<OptionDomains>();
    expectTypeOf<RuntimeOptionPage['domainComplete']>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<UmbrellaOptionPage['domainComplete']>().toEqualTypeOf<
      RuntimeOptionPage['domainComplete']
    >();
    expectTypeOf<OptionPageState['domainComplete']>().toEqualTypeOf<boolean>();
  });
});

describe('the non-host test doors', () => {
  it('publishes exactly the reviewed compiler root exports', () => {
    expect(Object.keys(compilerRoot).sort()).toEqual([...COMPILER_ROOT_EXPORTS]);
  });

  it('publishes exactly the reviewed names on each testing door', () => {
    expect(Object.keys(compilerTesting).sort()).toEqual([...COMPILER_TESTING_EXPORTS]);
    expect(Object.keys(runtimeTesting).sort()).toEqual([...RUNTIME_TESTING_EXPORTS]);
  });

  it('keeps every test oracle, counter and compiler walk off the host doors', () => {
    for (const door of [runtimeRoot, runtimeEvaluate, compilerRoot]) {
      for (const name of INSTRUMENTATION) expect(Object.keys(door)).not.toContain(name);
    }
  });

  it('planted instrumentation: a counter added to a host door is reported by name', () => {
    expect(
      unexpectedNames([...COMPILER_ROOT_EXPORTS, 'metaschemaValidations'], COMPILER_ROOT_EXPORTS),
    ).toEqual(['metaschemaValidations']);
    expect(
      unexpectedNames([...Object.keys(runtimeRoot), 'sealsPerformed'], Object.keys(runtimeRoot)),
    ).toEqual(['sealsPerformed']);
  });
});
