/**
 * Axiom's reference web renderer, as one door.
 *
 * It paints the host-neutral `RenderNode` tree `@azx-pbc/axiom-react` produces: every layout
 * container, every control in `CONTROLS`, the error summary and the records row bindings. The
 * package owns no rules and compiles nothing; a host supplies the compiled artifact through
 * `FormProvider`, its copy through `FormCopy`, and the capabilities the device cannot perform
 * (a signature service, a media picker, a position reading) through `HostActions`.
 *
 * The two seams replace different scopes, which is why both exist. `ControlComponents` replaces one
 * control and keeps the adapter's label, hint, error and wrapper; `LayoutComponents` replaces one
 * container and keeps the children the adapter already rendered. A host that wants both replaces
 * both, and a host with its own design system imports neither: it takes the bindings and paints the
 * tree itself.
 *
 * The stylesheets are separate doors so a host can ship its own:
 *
 *   import '@azx-pbc/axiom-web/tokens.css';
 *   import '@azx-pbc/axiom-web/styles.css';
 */
export { Control, ControlComponentsContext, ControlLabel } from './controls.js';
export type {
  ControlComponent,
  ControlComponentProps,
  ControlComponents,
  ControlConstraints,
  ControlLabelProps,
} from './controls.js';

export { LayoutComponentsContext } from './render/layout.js';
export type {
  ContainerKind,
  LayoutComponent,
  LayoutComponents,
  LayoutSlotProps,
} from './render/layout.js';

export {
  ErrorSummary,
  ERROR_SUMMARY_SUFFIX,
  LayoutTree,
  RenderedForm,
  renderWebFormError,
  useIssueList,
  useRevealTarget,
} from './render/dom.js';
export { WizardCheckpoints } from './wizard-checkpoints.js';
export type { IssueList, RevealTarget } from './render/dom.js';
export type { FormWidth } from './render/dom.js';

// The renderer's own copy path reaches one language, not nine. `formCopy` stays on the root for
// the page that resolves its language at runtime, and a host that imports `RenderedForm` alone
// drops it, and with it the eight catalogues and region tables it would otherwise carry.
export { FORM_COPY_LOCALES } from './copy/core.js';
export { FormCopyContext, useFormCopy, useHostCopy } from './copy/context.js';
export { formCopy } from './copy.js';
export type { FormCopy, HostCopy } from './copy/core.js';
export {
  HostActionsContext,
  useHostActions,
} from './host.js';
export type {
  BarcodeScanRequest,
  HostActions,
  HostPositionResult,
  MediaCaptureRequest,
  PositionCaptureRequest,
  SignatureCaptureRequest,
} from './host.js';

export {
  CaptureRefusedError,
  CAPTURE_COPY_LOCALES,
  DEFAULT_CAPTURE_MESSAGES,
  MediaCapture,
  SignatureCapture,
  browserCapturePlatform,
  cameraCount,
  captureKinds,
  captureMessages,
  classifyCaptureError,
  constraintsFor,
  elapsedText,
  fileAccept,
  forgetCaptureOutcome,
  hasLiveSource,
  kindNoun,
  rememberCaptureOutcome,
  rememberedCaptureOutcome,
  requestDevice,
  stopStream,
} from './capture/index.js';
export type {
  CapturedMedia,
  CaptureDevice,
  CaptureMediaKind,
  CaptureMessages,
  CapturePermission,
  CapturePermissionKind,
  CapturePlatform,
  CaptureRecorder,
  MediaCaptureProps,
  SignatureCaptureProps,
  SignatureMode,
} from './capture/index.js';

export { LocaleContext, useLocale } from './host.js';

/**
 * The browser's timer, as the wait a host hands `FormProvider` for a searched option source.
 *
 * The bindings read no clock, so a search that waits for the reader to stop typing borrows the
 * one this package's target has. A browser host passes this and gets the documented wait; a
 * search without a timer is refused before a loader is called.
 */
export function browserDefer(callback: () => void, delayMs: number): () => void {
  const handle = window.setTimeout(callback, delayMs);
  return (): void => {
    window.clearTimeout(handle);
  };
}

export { DatePicker } from './pickers/DatePicker.js';
export type { DatePickerProps } from './pickers/DatePicker.js';
export { TimeSegments } from './pickers/TimeSegments.js';
export type { TimeSegmentsProps } from './pickers/TimeSegments.js';
export { ScheduleField, SchedulePicker } from './schedule/SchedulePicker.js';
export type { SchedulePickerControlProps, SchedulePickerProps } from './schedule/SchedulePicker.js';
export {
  civilDate,
  civilKey,
  clockMinutes,
  durationLabel,
  isTimeslotValue,
  rangeLabel,
  scheduleText,
  slotOf,
  timeLabel,
} from './schedule/timeslot.js';
export type { ScheduleText, TimeslotSlot } from './schedule/timeslot.js';

export {
  THEME_ATTRIBUTES,
  THEME_DENSITIES,
  THEME_SCHEMES,
  THEME_TOKEN_NAMES,
  ThemeScope,
  applyBrandAccent,
  applyTheme,
  clearTheme,
} from './theme/index.js';
export type {
  AccentBrand,
  ApplyBrandResult,
  ApplyThemeResult,
  ThemeDensity,
  ThemeOptions,
  ThemeScheme,
  ThemeScopeProps,
  ThemeTokenName,
  ThemeTokens,
  TokenOverrideRefusal,
} from './theme/index.js';

export {
  MEDIA_BYTE_BASE,
  friendlyMediaType,
  humanSize,
  isImageMedia,
  mediaBytes,
  mediaDisplayLine,
  mediaId,
  mediaLine,
  mediaMime,
  mediaName,
  truncateMiddle,
} from './media.js';

/**
 * The ISO 3166-1 alpha-2 codes the reference address control offers, sorted and frozen.
 *
 * A host that paints its own address control reads the same list instead of restating it, so a
 * country the wire accepts never disappears because one copy of the table drifted.
 */
export { ALPHA2_COUNTRY_CODES } from './countries.js';

export {
  DEFAULT_DIGIT_POLICY,
  DIGIT_POLICIES,
  LOCALES,
  formatCivilDate,
  formatDecimal,
  formatMoney,
  isCanonicalMoneyText,
  isCivilDateString,
  isCurrencyCode,
  isDecimalString,
  resolveLocale,
  toArabicIndicDigits,
} from './format/index.js';
export type {
  CanonicalMoneyText,
  CivilDateString,
  CurrencyCode,
  DigitPolicy,
  Locale,
  MoneyDisplay,
} from './format/index.js';
