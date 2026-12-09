/**
 * Camera and microphone permission, as a state machine the capture panel can paint.
 *
 * A browser prompt is a decision the reader makes once per site, not a thing to ask for on
 * mount. This module therefore exposes *requests* and outcomes rather than a provider: the panel
 * calls `requestDevice` only from the reader's own button, the outcome is a tagged value that
 * names what happened, and the session remembers a refusal so the next attempt shows guidance
 * instead of prompting again. The media stream is returned to the caller, which owns its tracks;
 * nothing here keeps one alive.
 *
 * The platform is a parameter, not a global read, so the same state machine is exercised in a
 * browser, in jsdom, and in a Storybook story without a camera.
 */

import { mediaAcceptMatches } from '@azx-pbc/axiom-runtime';

/** The two device kinds a capture panel can ask for. */
export type CaptureDevice = 'camera' | 'microphone';

/** The outcomes a request can end in, one tag each. */
export type CapturePermissionKind =
  | 'granted'
  | 'denied'
  | 'dismissed'
  | 'missing'
  | 'busy'
  | 'insecure'
  | 'unsupported'
  | 'error';

/** What one permission request answered. */
export type CapturePermission =
  | { readonly kind: 'granted'; readonly stream: MediaStream }
  | { readonly kind: 'denied' }
  | { readonly kind: 'dismissed' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'busy' }
  | { readonly kind: 'insecure' }
  | { readonly kind: 'unsupported' }
  /**
   * A request that failed for a cause the browser did not name.
   *
   * The browser's own `message` is engine text, not a sentence a respondent can act on, and it
   * often repeats the sentence the panel would wrap it in. The panel states its own sentence for
   * this case, so no detail travels here.
   */
  | { readonly kind: 'error' };

/**
 * The slice of `MediaRecorder` the panel uses.
 *
 * Declared structurally so a fake recorder can stand at this platform boundary in tests and in a
 * review story; the browser's own class satisfies it as written.
 */
export interface CaptureRecorder {
  readonly mimeType: string;
  readonly state: 'inactive' | 'recording' | 'paused';
  ondataavailable: ((event: BlobEvent) => void) | null;
  onstop: ((event: Event) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  start(timeslice?: number): void;
  stop(): void;
}

/** The browser facilities a capture panel needs, injectable as one object. */
export interface CapturePlatform {
  /** Whether `getUserMedia` is reachable at all (a secure context with the API). */
  readonly devices: boolean;
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  enumerateDevices(): Promise<readonly MediaDeviceInfo[]>;
  /** The first media-recorder type this browser supports for a kind and optional `accept` list. */
  recorderMime(kind: 'audio' | 'video', accept?: readonly string[]): string | undefined;
  createRecorder(stream: MediaStream, mimeType: string): CaptureRecorder;
}

/**
 * The parameter-free, lower-case base media type (`audio/webm` from `audio/webm;codecs=opus`).
 *
 * `MediaRecorder` options accept codec parameters, while `mediaAcceptMatches` and the wire
 * `MIME_TYPE_PATTERN` compare the base `type/subtype` alone.
 */
export function baseMimeType(mime: string): string {
  const semi = mime.indexOf(';');
  return (semi === -1 ? mime : mime.slice(0, semi)).trim().toLowerCase();
}

export const RECORDER_CANDIDATES: Readonly<Record<'audio' | 'video', readonly string[]>> = {
  audio: ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'],
  video: ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'],
};

/** Whether `MediaRecorder.isTypeSupported` accepts one type, tolerating an absent class. */
function recorderSupports(type: string): boolean {
  try {
    return typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type);
  } catch {
    return false;
  }
}

/**
 * The platform a browser offers, or a stand-in that reports no devices.
 *
 * The stand-in is never asked for a stream: `devices` is false, so the panel paints the insecure
 * guidance and the file picker instead. That is the shape an old browser or a plain-http page
 * gets, rather than a button that throws.
 */
export function browserCapturePlatform(): CapturePlatform {
  const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
  const devices = media !== undefined && typeof media.getUserMedia === 'function';
  return {
    devices,
    getUserMedia: (constraints) => {
      if (media === undefined) {
        return Promise.reject(new DOMException('mediaDevices is unavailable', 'NotSupportedError'));
      }
      return media.getUserMedia(constraints);
    },
    enumerateDevices: () => {
      if (media === undefined) return Promise.resolve([]);
      return media.enumerateDevices();
    },
    recorderMime: (kind, accept) =>
      RECORDER_CANDIDATES[kind].find(
        (type) =>
          recorderSupports(type) &&
          (accept === undefined ||
            accept.length === 0 ||
            mediaAcceptMatches(accept, baseMimeType(type))),
      ),
    createRecorder: (stream, mimeType) => new MediaRecorder(stream, { mimeType }),
  };
}

/** The constraints a request states for one device, and the camera it should prefer. */
export function constraintsFor(
  device: CaptureDevice,
  facing: 'environment' | 'user',
  withAudio: boolean,
): MediaStreamConstraints {
  if (device === 'microphone') return { audio: true, video: false };
  return {
    audio: withAudio,
    video: { facingMode: { ideal: facing } },
  };
}

/** The name of an error-shaped value, without trusting its prototype. */
function namedError(value: unknown): { readonly name: string } {
  if (typeof value !== 'object' || value === null) return { name: '' };
  const name: unknown = Reflect.get(value, 'name');
  return { name: typeof name === 'string' ? name : '' };
}

/**
 * What a rejected `getUserMedia` means, by the DOMException name the browser states.
 *
 * A dismissal and a refusal are different facts — one closed the prompt unanswered, the other
 * said no — and so are an absent device and a busy one. The mapping is the whole vocabulary the
 * panel paints; an unknown name is an `error` whose sentence the panel writes, never the browser's
 * engine text and never a silent "denied" that would send the reader to the wrong setting.
 */
export function classifyCaptureError(error: unknown): CapturePermission {
  const { name } = namedError(error);
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return { kind: 'denied' };
    case 'AbortError':
      return { kind: 'dismissed' };
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return { kind: 'missing' };
    case 'NotReadableError':
    case 'TrackStartError':
      return { kind: 'busy' };
    case 'SecurityError':
    case 'TypeError':
      return { kind: 'insecure' };
    case 'NotSupportedError':
      return { kind: 'unsupported' };
    default:
      return { kind: 'error' };
  }
}

/** Ask one device for a stream. The caller owns the tracks and must stop them. */
export async function requestDevice(
  platform: CapturePlatform,
  device: CaptureDevice,
  facing: 'environment' | 'user',
  withAudio: boolean,
): Promise<CapturePermission> {
  if (!platform.devices) return { kind: 'insecure' };
  try {
    const stream = await platform.getUserMedia(constraintsFor(device, facing, withAudio));
    return { kind: 'granted', stream };
  } catch (error) {
    return classifyCaptureError(error);
  }
}

/**
 * What this browser session has already decided about one device.
 *
 * The map is the session's memory, not a permission cache: it records only the answer the reader
 * already gave, so a denial shows guidance and an explicit "Ask again" instead of making every
 * capture button prompt. `granted` is remembered too, but a stream is still requested per use —
 * permission is not a stream, and the tracks must be stopped when the panel closes.
 */
const remembered = new Map<CaptureDevice, CapturePermissionKind>();

/** The last outcome this session saw for a device, if any. */
export function rememberedCaptureOutcome(device: CaptureDevice): CapturePermissionKind | undefined {
  return remembered.get(device);
}

/** Record one outcome for the rest of the session. */
export function rememberCaptureOutcome(device: CaptureDevice, kind: CapturePermissionKind): void {
  remembered.set(device, kind);
}

/** Forget the session's answer so the next request may prompt again. */
export function forgetCaptureOutcome(device: CaptureDevice): void {
  remembered.delete(device);
}

/** Stop every track of a stream, tolerating one that is already stopped or absent. */
export function stopStream(stream: MediaStream | undefined): void {
  if (stream === undefined) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // A track that is already ended is the state this function exists to reach.
    }
  }
}

/** The number of video inputs the platform reports, for the camera-switch affordance. */
export async function cameraCount(platform: CapturePlatform): Promise<number> {
  try {
    const devices = await platform.enumerateDevices();
    return devices.filter((device) => device.kind === 'videoinput').length;
  } catch {
    return 0;
  }
}
