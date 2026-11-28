/**
 * The capture panels: one media panel, one signature pad, and the platform they stand on.
 *
 * A host that wants the reference panels imports these and supplies `store`; the panel produces
 * bytes, the host computes the digest and writes the `media_ref`. Nothing in this directory
 * uploads, stores or resolves a URL it did not create for a preview.
 */
export { MediaCapture, elapsedText } from './MediaCapture.js';
export type { CapturedMedia, MediaCaptureProps } from './MediaCapture.js';
export { SignatureCapture } from './SignatureCapture.js';
export type { SignatureCaptureProps, SignatureMode } from './SignatureCapture.js';
export {
  CAPTURE_COPY_LOCALES,
  captureMessages,
  DEFAULT_CAPTURE_MESSAGES,
} from './copy.js';
export type { CaptureMessages } from './copy.js';
export { captureKinds, fileAccept, hasLiveSource, kindNoun } from './media-kind.js';
export type { CaptureMediaKind } from './media-kind.js';
export {
  browserCapturePlatform,
  cameraCount,
  classifyCaptureError,
  constraintsFor,
  forgetCaptureOutcome,
  rememberCaptureOutcome,
  rememberedCaptureOutcome,
  requestDevice,
  stopStream,
} from './permissions.js';
export type {
  CaptureDevice,
  CapturePermission,
  CapturePermissionKind,
  CapturePlatform,
  CaptureRecorder,
} from './permissions.js';
export { CaptureRefusedError } from './refusal.js';
