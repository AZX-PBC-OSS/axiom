/**
 * One capture panel for a `media_ref`: live camera or microphone, a recording, or a file.
 *
 * The panel owns no storage and no digest. It produces a `Blob` and a filename, hands them to the
 * host's `store`, and paints the `media_ref` the host returns. Permission is asked only from the
 * reader's own "Use camera" or "Use microphone" action; the sentence beside that button says what
 * the browser is about to request and why. Every refusal is a state with words, the file picker
 * stays available in all of them, and no stream outlives the panel.
 */
import { MEDIA_EXTENSION_TYPES, mediaAcceptMatches } from '@azx-pbc/axiom-runtime';
import type { WireRecord } from '@azx-pbc/axiom-runtime';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ChangeEvent, ReactElement } from 'react';
import { friendlyMediaType, humanSize, mediaDisplayLine } from '../media.js';
import type { PartialUndefined } from '../merge-defined.js';
import { useLocale } from '../host.js';
import { captureMessages } from './copy.js';
import type { CaptureMessages } from './copy.js';
import { captureKinds, fileAccept, hasLiveSource } from './media-kind.js';
import type { CaptureMediaKind } from './media-kind.js';
import {
  RECORDER_CANDIDATES,
  baseMimeType,
  browserCapturePlatform,
  cameraCount,
  forgetCaptureOutcome,
  rememberCaptureOutcome,
  rememberedCaptureOutcome,
  requestDevice,
  stopStream,
} from './permissions.js';
import type {
  CaptureDevice,
  CapturePermission,
  CapturePermissionKind,
  CapturePlatform,
  CaptureRecorder,
} from './permissions.js';

/** The bytes one capture produced, before the host stores them. */
export interface CapturedMedia {
  readonly blob: Blob;
  readonly name: string;
  readonly mime: string;
  readonly source: 'camera' | 'files' | 'recorder';
  readonly durationMs?: number | undefined;
}

/** The props a media capture panel paints from. */
export interface MediaCaptureProps {
  /** The field's label: the panel's group name and the noun its sentences use. */
  readonly name: string;
  readonly description?: string | undefined;
  /** The declaration's accepted media types and extensions, passed through to the file input. */
  readonly accept?: readonly string[] | undefined;
  readonly minBytes?: number | undefined;
  readonly maxBytes?: number | undefined;
  readonly required?: boolean | undefined;
  /** A host or declaration refusal to paint beside the panel. */
  readonly error?: string | undefined;
  readonly disabled?: boolean | undefined;
  /** The browser facilities; a test or a story may supply a fake at this boundary. */
  readonly platform?: CapturePlatform | undefined;
  readonly messages?: PartialUndefined<CaptureMessages> | undefined;
  /**
   * Writes the bytes and answers the closed `media_ref`; storage is never the panel's.
   *
   * The signal aborts the moment the reader cancels, retakes, or leaves the panel, so a host can
   * stop an upload the record will never reference instead of leaving it to run unobserved.
   */
  readonly store: (media: CapturedMedia, signal: AbortSignal) => Promise<WireRecord | undefined>;
  /** Called after the host stored the bytes, with the reference it wrote. */
  readonly onCaptured?: ((reference: WireRecord) => void) | undefined;
  readonly onCancel?: (() => void) | undefined;
}

type LiveKind = 'image' | 'audio' | 'video';
type Facing = 'environment' | 'user';
type RefusedPermission = Exclude<CapturePermission, { readonly kind: 'granted' }>;

interface Review {
  readonly mediaKind: CaptureMediaKind;
  readonly blob: Blob;
  readonly url: string;
  readonly mime: string;
  readonly fileName: string;
  readonly source: 'camera' | 'files' | 'recorder';
  readonly durationMs?: number;
}

type CaptureView =
  | { readonly kind: 'choosing' }
  | { readonly kind: 'requesting'; readonly device: CaptureDevice; readonly live: LiveKind }
  | {
      readonly kind: 'refused';
      readonly device: CaptureDevice;
      readonly live: LiveKind;
      readonly permission: RefusedPermission;
    }
  | {
      readonly kind: 'live';
      readonly live: LiveKind;
      readonly facing: Facing;
      readonly cameras: number;
    }
  | {
      readonly kind: 'recording';
      readonly live: 'audio' | 'video';
      readonly elapsedMs: number;
    }
  | { readonly kind: 'review'; readonly review: Review }
  | { readonly kind: 'saving'; readonly review: Review }
  | { readonly kind: 'captured'; readonly review: Review; readonly reference: WireRecord }
  | {
      readonly kind: 'error';
      /** The catalogue's whole sentence for this failure. */
      readonly sentence: string;
      /** The host's reason, painted apart from the sentence rather than spliced into it. */
      readonly detail?: string;
      readonly review?: Review;
    };

/** A duration as `m:ss`, the reading a recorder states. */
export function elapsedText(milliseconds: number): string {
  const total = Math.max(0, Math.floor(milliseconds / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes)}:${String(seconds).padStart(2, '0')}`;
}

/** The device one live kind names for its refusal sentence. */
function deviceOf(kind: LiveKind): CaptureDevice {
  return kind === 'audio' ? 'microphone' : 'camera';
}

/**
 * Record a permission answer against the devices it is evidence about.
 *
 * A video asks for the camera and the microphone in one `getUserMedia` call; a photo or a voice
 * note asks for one device alone. A combined request that failed cannot say which of its two
 * devices refused or was absent, so nothing is remembered: filing it against the camera would
 * make a later photo field state a refusal the camera never gave, and the microphone the same. A
 * grant is evidence for both devices the request named.
 */
function rememberRequestOutcome(live: LiveKind, permission: CapturePermission): void {
  const covered: readonly CaptureDevice[] =
    live === 'video' ? ['camera', 'microphone'] : [deviceOf(live)];
  if (permission.kind !== 'granted' && covered.length > 1) return;
  for (const device of covered) rememberCaptureOutcome(device, permission.kind);
}

/**
 * Milliseconds from a monotonic clock.
 *
 * A recording's duration is persisted metadata, so it is measured rather than counted: a hidden
 * tab clamps timers and drops callbacks, and a sum of ticks would state a duration several times
 * shorter than the recording. `performance.now()` does not jump when the system clock is
 * corrected; the wall clock is only the fallback for a platform without a performance clock.
 */
function monotonicNow(): number {
  const clock = globalThis.performance;
  return clock === undefined ? Date.now() : clock.now();
}

/** A remembered outcome as the refusal view's shape, without a stream. */
function permissionOfKind(kind: CapturePermissionKind): RefusedPermission {
  switch (kind) {
    case 'granted':
      return { kind: 'error' };
    case 'error':
      return { kind: 'error' };
    default:
      return { kind };
  }
}

/** The media type a file states, or the type its extension denotes through the closed table. */
function mimeOfFile(file: File): string {
  const stated = baseMimeType(file.type);
  if (stated !== '') return stated;
  const dot = file.name.lastIndexOf('.');
  if (dot === -1) return '';
  return MEDIA_EXTENSION_TYPES.get(file.name.slice(dot).toLowerCase()) ?? '';
}

/** The file extension a recorder's media type implies, so the named file matches its bytes. */
function extensionForMime(mime: string): string {
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('mp4') || mime.includes('quicktime')) return 'mp4';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('mpeg')) return 'mp3';
  return 'bin';
}

/** The kind a media type belongs to, for the preview and the noun. */
function kindOfMime(mime: string, fallback: CaptureMediaKind): CaptureMediaKind {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  return fallback;
}

/** The host's stated reason for an error-shaped value, when it carried one. */
function detailOf(error: unknown): string | undefined {
  if (error instanceof Error && error.message !== '') return error.message;
  return undefined;
}

/**
 * One capture panel.
 *
 * The state machine is the visible surface: choosing, requesting, refused, live, recording,
 * review, saving, captured and error. Only `requesting` calls `getUserMedia`, and only an event
 * handler can enter it; there is no effect that opens a device on mount.
 */
export function MediaCapture(props: MediaCaptureProps): ReactElement {
  const {
    name,
    description,
    accept,
    minBytes,
    maxBytes,
    required = false,
    error,
    disabled = false,
    platform: suppliedPlatform,
    messages: overrides,
    store,
    onCaptured,
    onCancel,
  } = props;
  const locale = useLocale();
  const messages = captureMessages(locale, overrides);
  const platform = suppliedPlatform ?? browserCapturePlatform();
  const kinds = captureKinds(accept);
  const cameraAdmitted =
    accept === undefined || accept.length === 0 || mediaAcceptMatches(accept, 'image/jpeg');
  const admittedRecorderMime = (live: 'audio' | 'video'): string | undefined => {
    const candidate = platform.recorderMime(live, accept);
    if (candidate === undefined) return undefined;
    const base = baseMimeType(candidate);
    if (accept !== undefined && accept.length > 0 && !mediaAcceptMatches(accept, base)) {
      return undefined;
    }
    return candidate;
  };
  const declarationAdmitsRecorder = (live: 'audio' | 'video'): boolean =>
    accept === undefined ||
    accept.length === 0 ||
    RECORDER_CANDIDATES[live].some((candidate) =>
      mediaAcceptMatches(accept, baseMimeType(candidate)),
    );
  const liveKinds = kinds.filter(hasLiveSource).filter((live) => {
    if (live === 'image') return cameraAdmitted;
    if (admittedRecorderMime(live) !== undefined) return true;
    // When the platform cannot record at all, keep the disabled affordance with its browser-support
    // guidance only if the declaration actually admits a recorder format.
    return platform.recorderMime(live) === undefined && declarationAdmitsRecorder(live);
  });
  const baseId = useId();
  const legendId = `${baseId}-legend`;
  const descriptionId = `${baseId}-description`;
  const fileId = `${baseId}-file`;
  const permissionId = `${baseId}-permission`;
  const recordingId = `${baseId}-recording`;

  const [view, setView] = useState<CaptureView>({ kind: 'choosing' });
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const panelRef = useRef<HTMLFieldSetElement | null>(null);
  const previousKindRef = useRef<CaptureView['kind']>('choosing');
  const recorderRef = useRef<CaptureRecorder | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  /** When the running recording started, on the monotonic clock; `undefined` when none runs. */
  const startedAtRef = useRef<number | undefined>(undefined);
  const urlRef = useRef<string | undefined>(undefined);
  /** Whether the panel is still mounted; a permission prompt can resolve after an unmount. */
  const mountedRef = useRef(true);
  /**
   * The interaction that owns the panel, advanced by every new attempt and every abandoning act.
   *
   * A permission prompt, a device count, an encoder and a host store all answer later than they
   * are asked. Mount state cannot tell those answers apart, so each attempt carries the epoch it
   * began in and paints nothing once a newer interaction has begun.
   */
  const attemptRef = useRef(0);
  /** The store request this panel may still be waiting on, so leaving can stop it. */
  const saveRef = useRef<AbortController | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const clearTimer = (): void => {
    if (timerRef.current !== undefined) {
      window.clearInterval(timerRef.current);
      timerRef.current = undefined;
    }
    startedAtRef.current = undefined;
  };

  const beginAttempt = (): number => {
    attemptRef.current += 1;
    return attemptRef.current;
  };

  /** The running recording's measured elapsed time, never a sum of timer callbacks. */
  const elapsedSinceStart = (): number => {
    const startedAt = startedAtRef.current;
    return startedAt === undefined ? 0 : Math.max(0, Math.round(monotonicNow() - startedAt));
  };

  /** Whether an answer from `attempt` still owns this panel. */
  const ownsAttempt = (attempt: number): boolean =>
    mountedRef.current && attempt === attemptRef.current;

  /** Stop waiting on the host's store: the capture it belongs to is no longer wanted here. */
  const abandonSave = useCallback((): void => {
    const controller = saveRef.current;
    saveRef.current = null;
    controller?.abort();
  }, []);

  const releaseStream = (): void => {
    stopStream(streamRef.current ?? undefined);
    streamRef.current = null;
    setStream(null);
    setCameraReady(false);
  };

  const releaseUrl = (): void => {
    if (urlRef.current !== undefined) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = undefined;
    }
  };

  /** Stop a recorder that is still running, without letting its `stop` paint a closed panel. */
  const stopRecorder = (): void => {
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder === null || recorder.state === 'inactive') return;
    recorder.ondataavailable = null;
    recorder.onstop = null;
    recorder.onerror = null;
    try {
      recorder.stop();
    } catch {
      // A recorder that already ended is the state this function exists to reach.
    }
  };

  /**
   * Leave whatever the panel was doing: stop the clock, the recorder and the device.
   *
   * The recorded bytes go with them. `stopRecorder` detaches the recorder's callbacks, so the
   * `onstop` that normally drains `chunksRef` can never arrive: a reset, a cancel or a chosen file
   * would otherwise keep every buffered Blob of an abandoned attempt alive in a mounted panel.
   */
  const stopEverything = (): void => {
    clearTimer();
    stopRecorder();
    chunksRef.current = [];
    releaseStream();
  };

  // The panel's lifetime, not a state transition, owns the release: a close, a route change and
  // an unmount all take the same path, and no track outlives the element that showed it. Re-arming
  // `mountedRef` in the effect body preserves liveness across React StrictMode's effect replay.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      // A prompt the reader left open can grant after this cleanup has run, so the async
      // acquisition reads this before it stores a track nobody will release.
      mountedRef.current = false;
      abandonSave();
      if (timerRef.current !== undefined) {
        window.clearInterval(timerRef.current);
        timerRef.current = undefined;
      }
      const recorder = recorderRef.current;
      recorderRef.current = null;
      if (recorder !== null && recorder.state !== 'inactive') {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onerror = null;
        try {
          recorder.stop();
        } catch {
          // Already stopped.
        }
      }
      const active = streamRef.current;
      if (active !== null) {
        for (const track of active.getTracks()) {
          try {
            track.stop();
          } catch {
            // A track that is already ended is the state this cleanup exists to reach.
          }
        }
      }
      streamRef.current = null;
      if (urlRef.current !== undefined) {
        URL.revokeObjectURL(urlRef.current);
        urlRef.current = undefined;
      }
    };
  }, [abandonSave, mountedRef, timerRef, streamRef, urlRef]);

  // A state change removes the control the reader just pressed. Moving focus to the group keeps
  // the new state announced instead of dropping focus onto the document body; the initial
  // choosing panel is left alone so mounting the dialog does not steal focus from the page.
  useEffect(() => {
    if (previousKindRef.current !== view.kind && view.kind !== 'choosing') {
      panelRef.current?.focus();
    }
    previousKindRef.current = view.kind;
  }, [view.kind]);

  // The callback ref is memoised on `stream`, so React re-attaches only when the stream changes or
  // when the `<video>` element mounts across the live and recording branches, never on unrelated
  // renders such as metadata events or 250 ms recording timer ticks.
  const attachVideo = useCallback(
    (node: HTMLVideoElement | null): void => {
      videoRef.current = node;
      if (node === null) return;
      if (stream === null) {
        node.srcObject = null;
        return;
      }
      if (node.srcObject !== stream) {
        node.srcObject = stream;
        const played = node.play();
        if (played !== undefined) void played.catch(() => undefined);
      }
    },
    [stream],
  );

  const reset = (): void => {
    beginAttempt();
    abandonSave();
    stopEverything();
    releaseUrl();
    setView({ kind: 'choosing' });
  };

  const cancel = (): void => {
    beginAttempt();
    abandonSave();
    stopEverything();
    releaseUrl();
    setView({ kind: 'choosing' });
    onCancel?.();
  };

  const askLive = async (live: LiveKind, facing: Facing): Promise<void> => {
    const device = deviceOf(live);
    const remembered = rememberedCaptureOutcome(device);
    if (remembered !== undefined && remembered !== 'granted') {
      setView({ kind: 'refused', device, live, permission: permissionOfKind(remembered) });
      return;
    }
    const attempt = beginAttempt();
    setView({ kind: 'requesting', device, live });
    const permission = await requestDevice(platform, device, facing, live === 'video');
    if (!ownsAttempt(attempt)) {
      // The reader stopped, cancelled or started something newer while the prompt was open.
      // Nothing will ever show a granted stream, so it is released rather than left live under a
      // panel that has already said the device is off.
      if (permission.kind === 'granted') stopStream(permission.stream);
      return;
    }
    rememberRequestOutcome(live, permission);
    if (permission.kind !== 'granted') {
      setView({ kind: 'refused', device, live, permission });
      return;
    }
    stopStream(streamRef.current ?? undefined);
    streamRef.current = permission.stream;
    setStream(permission.stream);
    setCameraReady(live === 'audio');
    const cameras = live === 'image' || live === 'video' ? await cameraCount(platform) : 0;
    if (!ownsAttempt(attempt)) {
      // A later interaction may already own the panel with its own stream; only this attempt's
      // own preview is released here.
      if (streamRef.current === permission.stream) releaseStream();
      return;
    }
    setView({ kind: 'live', live, facing, cameras });
  };

  const askAgain = (live: LiveKind, facing: Facing): void => {
    forgetCaptureOutcome(deviceOf(live));
    void askLive(live, facing);
  };

  const startRecording = (live: 'audio' | 'video', facing: Facing): void => {
    const streamNow = streamRef.current;
    if (streamNow === null) {
      void askLive(live, facing);
      return;
    }
    const recorderType = admittedRecorderMime(live);
    if (recorderType === undefined) {
      releaseStream();
      setView({
        kind: 'refused',
        device: deviceOf(live),
        live,
        permission: { kind: 'unsupported' },
      });
      return;
    }
    const mime = baseMimeType(recorderType);
    const fileName = `recording.${extensionForMime(mime)}`;
    chunksRef.current = [];
    let recordedBytes = 0;
    let refusedByLimit = false;
    let recorder: CaptureRecorder;
    try {
      recorder = platform.createRecorder(streamNow, recorderType);
    } catch {
      releaseStream();
      setView({
        kind: 'refused',
        device: deviceOf(live),
        live,
        permission: { kind: 'unsupported' },
      });
      return;
    }
    const kind = live;
    const attempt = attemptRef.current;
    startedAtRef.current = monotonicNow();
    recorder.ondataavailable = (event) => {
      if (!ownsAttempt(attempt) || refusedByLimit) return;
      if (event.data.size === 0) return;
      chunksRef.current.push(event.data);
      recordedBytes += event.data.size;
      if (maxBytes !== undefined && recordedBytes > maxBytes) {
        // The declaration refuses this recording already; stop before a longer one is written, and
        // detach the recorder callbacks so the async `stop` event cannot overwrite this refusal.
        refusedByLimit = true;
        clearTimer();
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onerror = null;
        recorderRef.current = null;
        chunksRef.current = [];
        try {
          recorder.stop();
        } catch {
          // A recorder that already ended is the state this branch exists to reach.
        }
        const sentence = messages.fileTooLarge(
          fileName,
          humanSize(recordedBytes, locale),
          humanSize(maxBytes, locale),
        );
        releaseStream();
        setView({ kind: 'error', sentence });
      }
    };
    recorder.onerror = () => {
      if (!ownsAttempt(attempt) || refusedByLimit) return;
      // The browser flushes final data and stop after an error. The failure is terminal, so those
      // events must not turn the partial bytes into a reviewable capture.
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      clearTimer();
      recorderRef.current = null;
      chunksRef.current = [];
      releaseStream();
      setView({ kind: 'error', sentence: messages.recorderStopped });
    };
    recorder.onstop = () => {
      if (!ownsAttempt(attempt) || refusedByLimit) return;
      const durationMs = elapsedSinceStart();
      clearTimer();
      recorderRef.current = null;
      const blob = new Blob(chunksRef.current, { type: mime });
      chunksRef.current = [];
      releaseStream();
      if (blob.size === 0) {
        setView({ kind: 'error', sentence: messages.emptyCapture });
        return;
      }
      releaseUrl();
      const url = URL.createObjectURL(blob);
      urlRef.current = url;
      setView({
        kind: 'review',
        review: {
          mediaKind: kind,
          blob,
          url,
          mime,
          fileName,
          source: 'recorder',
          durationMs,
        },
      });
    };
    recorderRef.current = recorder;
    try {
      recorder.start(250);
    } catch {
      recorderRef.current = null;
      releaseStream();
      setView({ kind: 'error', sentence: messages.recorderFailedToStart });
      return;
    }
    setView({ kind: 'recording', live, elapsedMs: 0 });
    // The timer only repaints the progress; the persisted duration is measured at stop.
    timerRef.current = window.setInterval(() => {
      const elapsedMs = elapsedSinceStart();
      setView((current) => (current.kind === 'recording' ? { ...current, elapsedMs } : current));
    }, 250);
  };

  const stopRecording = (): void => {
    // The recorder answers `stop` in a later task, so its own clock keeps the display honest until
    // then; `onstop` reads the elapsed time and ends both once it fires.
    recorderRef.current?.stop();
    recorderRef.current = null;
  };

  const switchCamera = async (live: LiveKind, facing: Facing): Promise<void> => {
    const next: Facing = facing === 'environment' ? 'user' : 'environment';
    const attempt = beginAttempt();
    releaseStream();
    const permission = await requestDevice(platform, 'camera', next, live === 'video');
    if (!ownsAttempt(attempt)) {
      if (permission.kind === 'granted') stopStream(permission.stream);
      return;
    }
    rememberRequestOutcome(live, permission);
    if (permission.kind !== 'granted') {
      setView({ kind: 'refused', device: 'camera', live, permission });
      return;
    }
    stopStream(streamRef.current ?? undefined);
    streamRef.current = permission.stream;
    setStream(permission.stream);
    setCameraReady(false);
    const cameras = await cameraCount(platform);
    if (!ownsAttempt(attempt)) {
      if (streamRef.current === permission.stream) releaseStream();
      return;
    }
    setView({ kind: 'live', live, facing: next, cameras });
  };

  const takePhoto = (facing: Facing): void => {
    const video = videoRef.current;
    if (video === null || streamRef.current === null) {
      setView({ kind: 'error', sentence: messages.cameraNotReady });
      return;
    }
    const width = video.videoWidth === 0 ? 1280 : video.videoWidth;
    const height = video.videoHeight === 0 ? 720 : video.videoHeight;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (context === null) {
      setView({ kind: 'error', sentence: messages.imageNotDrawn });
      return;
    }
    context.drawImage(video, 0, 0, width, height);
    const attempt = attemptRef.current;
    const finish = (blob: Blob | null): void => {
      if (!ownsAttempt(attempt)) {
        // The reader stopped the camera, cancelled or left while `canvas.toBlob` was encoding, so
        // the bytes belong to a capture nobody is waiting for; the stream is already released.
        return;
      }
      if (blob === null) {
        releaseStream();
        setView({ kind: 'error', sentence: messages.emptyCapture });
        return;
      }
      const url = URL.createObjectURL(blob);
      releaseStream();
      releaseUrl();
      urlRef.current = url;
      setView({
        kind: 'review',
        review: {
          mediaKind: 'image',
          blob,
          url,
          mime: blob.type === '' ? 'image/jpeg' : baseMimeType(blob.type),
          fileName: facing === 'user' ? 'selfie.jpg' : 'photo.jpg',
          source: 'camera',
        },
      });
    };
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob(finish, 'image/jpeg', 0.92);
    } else {
      finish(null);
    }
  };

  /**
   * Why these bytes are outside the declaration, in words a reader can act on.
   *
   * The same check runs for a chosen file and for a photo or recording the platform produced,
   * so a camera capture cannot upload bytes the declaration already refuses. The adapter repeats
   * the check on the reference it receives; this is the earlier refusal the declaration entitles
   * the panel to make.
   */
  const declaredRefusal = (bytes: number, mime: string, fileName: string): string | undefined => {
    if (
      accept !== undefined &&
      accept.length > 0 &&
      (mime === '' || !mediaAcceptMatches(accept, mime))
    ) {
      return messages.fileTypeRefused(fileName, mime, accept);
    }
    if (maxBytes !== undefined && bytes > maxBytes) {
      return messages.fileTooLarge(fileName, humanSize(bytes, locale), humanSize(maxBytes, locale));
    }
    if (minBytes !== undefined && bytes < minBytes) {
      return messages.fileTooSmall(fileName, humanSize(bytes, locale), humanSize(minBytes, locale));
    }
    if (mime === '') return messages.fileUnreadable(fileName);
    return undefined;
  };

  const chooseFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    // The same path may be chosen again after a refusal; a cleared value is what allows it.
    input.value = '';
    if (file === undefined) return;
    // A chosen file replaces whatever live or pending capture the panel was showing. Invalidate
    // that attempt before painting the file so its grant, encoder or recorder cannot answer over
    // the replacement, and release the device the file no longer needs.
    beginAttempt();
    abandonSave();
    stopEverything();
    releaseUrl();
    const mime = mimeOfFile(file);
    const refused = declaredRefusal(file.size, mime, file.name);
    if (refused !== undefined) {
      setView({ kind: 'error', sentence: refused });
      return;
    }
    const url = URL.createObjectURL(file);
    urlRef.current = url;
    const inferred = kinds.find((kind) => kind !== 'file') ?? 'file';
    setView({
      kind: 'review',
      review: {
        mediaKind: kindOfMime(mime, inferred),
        blob: file,
        url,
        mime,
        fileName: file.name,
        source: 'files',
      },
    });
  };

  const save = async (review: Review): Promise<void> => {
    // The saving repaint is too late to reject a second press in the same task. The controller's
    // presence is the synchronous in-flight guard; reset, cancel and settlement all clear it.
    if (saveRef.current !== null) return;
    const refused = declaredRefusal(review.blob.size, review.mime, review.fileName);
    if (refused !== undefined) {
      setView({ kind: 'error', review, sentence: refused });
      return;
    }
    const attempt = beginAttempt();
    abandonSave();
    const controller = new AbortController();
    saveRef.current = controller;
    setView({ kind: 'saving', review });
    try {
      const reference = await store(
        {
          blob: review.blob,
          name: review.fileName,
          mime: review.mime,
          source: review.source,
          ...(review.durationMs === undefined ? {} : { durationMs: review.durationMs }),
        },
        controller.signal,
      );
      if (!ownsAttempt(attempt)) return;
      saveRef.current = null;
      if (reference === undefined) {
        setView({ kind: 'error', review, sentence: messages.storeFailed() });
        return;
      }
      setView({ kind: 'captured', review, reference });
      onCaptured?.(reference);
    } catch (caught) {
      if (!ownsAttempt(attempt)) return;
      saveRef.current = null;
      const detail = detailOf(caught);
      setView({
        kind: 'error',
        review,
        sentence: messages.storeFailed(),
        ...(detail === undefined ? {} : { detail }),
      });
    }
  };

  const declaredKinds = accept !== undefined && accept.length > 0;
  const fileKind: CaptureMediaKind = declaredKinds
    ? (kinds.find((kind) => kind !== 'file') ?? 'file')
    : 'file';
  const descriptionText = description ?? messages.mediaIntro(fileKind, name);
  const fileAcceptValue = fileAccept('file', accept);

  const permissionText = (
    permission: RefusedPermission,
    device: CaptureDevice,
    live: LiveKind,
  ): string => {
    switch (permission.kind) {
      case 'denied':
        return messages.permissionDenied(device, live);
      case 'dismissed':
        return messages.permissionDismissed(device, live);
      case 'missing':
        return messages.deviceMissing(device, live);
      case 'busy':
        return messages.deviceBusy(device, live);
      case 'insecure':
        return messages.insecure;
      case 'unsupported':
        return messages.unsupportedRecorder(live);
      case 'error':
        return messages.deviceFailed;
    }
  };

  const canAskAgain = (permission: RefusedPermission): boolean =>
    permission.kind === 'denied' ||
    permission.kind === 'dismissed' ||
    permission.kind === 'missing' ||
    permission.kind === 'busy' ||
    permission.kind === 'error';

  const recorderAvailable = (live: LiveKind): boolean =>
    live === 'image' || admittedRecorderMime(live) !== undefined;

  const renderPreview = (review: Review): ReactElement => {
    switch (review.mediaKind) {
      case 'image':
        return <img className="ax-capture__preview" src={review.url} alt="" />;
      case 'audio':
        return (
          <audio
            className="ax-capture__preview"
            src={review.url}
            controls
            aria-label={messages.mediaPlayerLabel(review.mediaKind)}
          />
        );
      case 'video':
        return (
          <video
            className="ax-capture__preview"
            src={review.url}
            controls
            playsInline
            aria-label={messages.mediaPlayerLabel(review.mediaKind)}
          />
        );
      case 'file':
        return <p className="ax-capture__file-line">{review.fileName}</p>;
    }
  };

  const renderLivePreview = (live: LiveKind): ReactElement | null => {
    if (live === 'audio') return null;
    return (
      <video
        ref={attachVideo}
        className="ax-capture__live"
        playsInline
        muted
        autoPlay
        aria-label={messages.livePreview(live)}
        onLoadedMetadata={() => setCameraReady(true)}
        onCanPlay={() => setCameraReady(true)}
      />
    );
  };

  const reviewType =
    view.kind === 'review' || view.kind === 'saving' || view.kind === 'captured'
      ? friendlyMediaType(view.review.mime)
      : '';

  return (
    <fieldset
      ref={panelRef}
      className="ax-capture"
      disabled={disabled}
      aria-describedby={descriptionId}
      data-capture={view.kind}
      id={legendId}
      tabIndex={-1}
    >
      <legend className="ax-capture__legend">
        {name}
        {required ? (
          <>
            {' '}
            <span className="ax-capture__required">{messages.requiredMarker}</span>
          </>
        ) : null}
      </legend>
      <p className="ax-hint" id={descriptionId}>
        {descriptionText}
      </p>
      {error === undefined ? null : (
        <p className="ax-error" role="alert">
          {error}
        </p>
      )}
      {required ? <p className="ax-hint">{messages.required}</p> : null}

      {view.kind === 'choosing' ? (
        <div className="ax-capture__sources">
          {liveKinds.map((live) => {
            const device = deviceOf(live);
            const remembersRefusal = rememberedCaptureOutcome(device);
            const available = recorderAvailable(live);
            return (
              <div className="ax-capture__source" key={live}>
                <button
                  type="button"
                  className="ax-button ax-button--secondary"
                  onClick={() => void askLive(live, 'environment')}
                  disabled={!available}
                  aria-describedby={`${permissionId}-${live}`}
                >
                  {messages.startLive(live)}
                </button>
                <p className="ax-hint" id={`${permissionId}-${live}`}>
                  {available
                    ? messages.permissionExplanation(device, live, name)
                    : messages.unsupportedRecorder(live)}
                </p>
                {remembersRefusal === undefined || remembersRefusal === 'granted' ? null : (
                  <p className="ax-hint" data-capture-remembered={remembersRefusal}>
                    {permissionText(permissionOfKind(remembersRefusal), device, live)}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      ) : null}

      {view.kind === 'requesting' ? (
        <p className="ax-capture__status" role="status">
          {messages.permissionExplanation(view.device, view.live, name)}
        </p>
      ) : null}

      {view.kind === 'refused' ? (
        <div className="ax-capture__refusal" role="alert">
          <p>{permissionText(view.permission, view.device, view.live)}</p>
          {canAskAgain(view.permission) ? (
            <button
              type="button"
              className="ax-button ax-button--secondary"
              onClick={() => askAgain(view.live, 'environment')}
            >
              {messages.askAgain}
            </button>
          ) : null}
        </div>
      ) : null}

      {view.kind === 'live' ? (
        <div className="ax-capture__live-wrap">
          {renderLivePreview(view.live)}
          <div className="ax-actions">
            {view.live === 'image' ? (
              <button
                type="button"
                className="ax-button ax-button--secondary"
                onClick={() => takePhoto(view.facing)}
                disabled={!cameraReady}
              >
                {messages.takePhoto}
              </button>
            ) : (
              <button
                type="button"
                className="ax-button ax-button--secondary"
                onClick={() => {
                  if (view.live !== 'image') {
                    startRecording(view.live, view.facing);
                  }
                }}
              >
                {messages.startRecording}
              </button>
            )}
            {view.live !== 'audio' && view.cameras > 1 ? (
              <button
                type="button"
                className="ax-button ax-button--secondary"
                onClick={() => void switchCamera(view.live, view.facing)}
              >
                {messages.switchCamera}
              </button>
            ) : null}
            <button type="button" className="ax-button ax-button--danger" onClick={() => reset()}>
              {messages.stopLive(view.live)}
            </button>
          </div>
        </div>
      ) : null}

      {view.kind === 'recording' ? (
        <div className="ax-capture__recording">
          {renderLivePreview(view.live)}
          <p className="ax-capture__timer" role="timer" aria-live="off" id={recordingId}>
            {messages.recordingState(elapsedText(view.elapsedMs))}
          </p>
          <p className="ax-capture__status" role="status">
            {messages.recordingStarted}
          </p>
          <div className="ax-actions">
            <button
              type="button"
              className="ax-button ax-button--danger"
              onClick={() => stopRecording()}
            >
              {messages.stopRecording}
            </button>
          </div>
        </div>
      ) : null}

      {view.kind === 'review' || view.kind === 'saving' || view.kind === 'captured' ? (
        <div className="ax-capture__review">
          {renderPreview(view.review)}
          <p className="ax-capture__file-line">
            {view.review.fileName} · {humanSize(view.review.blob.size, locale)}
            {reviewType === '' ? null : ` · ${reviewType}`}
          </p>
          {view.review.durationMs === undefined ? null : (
            <p className="ax-capture__timer">
              {messages.recordedState(elapsedText(view.review.durationMs))}
            </p>
          )}
          {view.kind === 'review' && view.review.durationMs !== undefined ? (
            <p className="ax-capture__status" role="status">
              {messages.recordingStopped(elapsedText(view.review.durationMs))}
            </p>
          ) : null}
          <a className="ax-capture__open" href={view.review.url} target="_blank" rel="noreferrer">
            {messages.openPreview(view.review.mediaKind)}
          </a>
          {view.kind === 'captured' ? (
            <>
              <p className="ax-capture__status" role="status">
                {messages.stored()}
              </p>
              <p className="ax-capture__file-line">
                {mediaDisplayLine(view.reference, 28, locale)}
              </p>
            </>
          ) : null}
          {view.kind === 'saving' ? (
            <p className="ax-capture__status" role="status">
              {messages.saving}
            </p>
          ) : null}
          <div className="ax-actions">
            {view.kind === 'captured' ? null : (
              <button
                type="button"
                className="ax-button ax-button--secondary"
                onClick={() => void save(view.review)}
                disabled={view.kind === 'saving'}
              >
                {messages.applyCapture(view.review.mediaKind)}
              </button>
            )}
            <button
              type="button"
              className="ax-button ax-button--secondary"
              onClick={() => {
                const source = view.review.source;
                const mediaKind = view.review.mediaKind;
                reset();
                if (source === 'recorder' && (mediaKind === 'audio' || mediaKind === 'video')) {
                  void askLive(mediaKind, 'environment');
                } else if (source === 'camera') {
                  void askLive('image', 'environment');
                }
              }}
              disabled={view.kind === 'saving'}
            >
              {messages.retake(view.review.mediaKind)}
            </button>
          </div>
        </div>
      ) : null}

      {view.kind === 'error' ? (
        <div className="ax-capture__error" role="alert">
          <p>{view.sentence}</p>
          {view.detail === undefined ? null : (
            <p className="ax-hint" data-capture-detail="">
              {view.detail}
            </p>
          )}
          {view.review === undefined ? null : (
            <div className="ax-actions">
              <button
                type="button"
                className="ax-button ax-button--secondary"
                onClick={() => {
                  const review = view.review;
                  if (review !== undefined) void save(review);
                }}
              >
                {messages.applyCapture(view.review.mediaKind)}
              </button>
            </div>
          )}
        </div>
      ) : null}

      {view.kind === 'saving' ? null : (
        <div className="ax-capture__file">
          <label className="ax-label" htmlFor={fileId}>
            {messages.chooseFile(fileKind)}
          </label>
          <input
            id={fileId}
            className="ax-capture__file-input"
            type="file"
            accept={fileAcceptValue}
            onChange={(event) => void chooseFile(event)}
          />
        </div>
      )}

      <div className="ax-actions ax-capture__actions">
        <button type="button" className="ax-button ax-button--secondary" onClick={cancel}>
          {messages.cancel}
        </button>
      </div>
    </fieldset>
  );
}
