// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  classifyCaptureError,
  constraintsFor,
  forgetCaptureOutcome,
  rememberCaptureOutcome,
  rememberedCaptureOutcome,
  requestDevice,
} from '@azx-pbc/axiom-web';
import type { CapturePlatform } from '@azx-pbc/axiom-web';
import { resetCaptureMemory } from './capture-memory.js';

/**
 * Permission is a state machine with one branch per DOMException the browser states.
 *
 * These cases execute the branch itself rather than a browser's prompt: the name is the whole
 * vocabulary the panel paints, so a name that maps to the wrong sentence would send a reader to
 * the wrong setting. `requestDevice` is the only door that calls the platform, which is why the
 * memory and the "no request on mount" rules are provable here.
 */
beforeEach(() => {
  resetCaptureMemory();
});

function rejecting(error: unknown): CapturePlatform {
  return {
    devices: true,
    getUserMedia: () => Promise.reject(error),
    enumerateDevices: () => Promise.resolve([]),
    recorderMime: () => undefined,
    createRecorder: () => {
      throw new Error('no recorder');
    },
  };
}

function domError(name: string, message = 'refused'): DOMException {
  return new DOMException(message, name);
}

describe('the permission branches', () => {
  it.each([
    ['NotAllowedError', 'denied'],
    ['PermissionDeniedError', 'denied'],
    ['AbortError', 'dismissed'],
    ['NotFoundError', 'missing'],
    ['DevicesNotFoundError', 'missing'],
    ['OverconstrainedError', 'missing'],
    ['NotReadableError', 'busy'],
    ['TrackStartError', 'busy'],
    ['SecurityError', 'insecure'],
    ['TypeError', 'insecure'],
    ['NotSupportedError', 'unsupported'],
  ] as const)('%s becomes %s', (name, kind) => {
    expect(classifyCaptureError(domError(name))).toEqual({ kind });
  });

  it('keeps an unknown error as an error cause, not as a denial or the browser’s sentence', () => {
    expect(classifyCaptureError(domError('WeirdError', 'the device went away'))).toEqual({
      kind: 'error',
    });
  });

  it('reports an insecure context without touching the platform', async () => {
    const getUserMedia = vi.fn<CapturePlatform['getUserMedia']>();
    const platform: CapturePlatform = {
      devices: false,
      getUserMedia,
      enumerateDevices: () => Promise.resolve([]),
      recorderMime: () => undefined,
      createRecorder: () => {
        throw new Error('no recorder');
      },
    };
    await expect(requestDevice(platform, 'camera', 'environment', false)).resolves.toEqual({
      kind: 'insecure',
    });
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it.each([
    ['NotAllowedError', { kind: 'denied' }],
    ['AbortError', { kind: 'dismissed' }],
    ['NotFoundError', { kind: 'missing' }],
    ['NotReadableError', { kind: 'busy' }],
    ['SecurityError', { kind: 'insecure' }],
  ] as const)('requestDevice turns %s into the visible state', async (name, expected) => {
    await expect(
      requestDevice(rejecting(domError(name)), 'camera', 'environment', false),
    ).resolves.toEqual(expected);
  });
});

describe('the session memory', () => {
  it('remembers one device without affecting the other', () => {
    rememberCaptureOutcome('camera', 'denied');
    expect(rememberedCaptureOutcome('camera')).toBe('denied');
    expect(rememberedCaptureOutcome('microphone')).toBeUndefined();
    forgetCaptureOutcome('camera');
    expect(rememberedCaptureOutcome('camera')).toBeUndefined();
  });
});

describe('the request constraints', () => {
  it('asks a camera for the rear lens and no audio unless a video needs it', () => {
    expect(constraintsFor('camera', 'environment', false)).toEqual({
      audio: false,
      video: { facingMode: { ideal: 'environment' } },
    });
    expect(constraintsFor('camera', 'user', true)).toEqual({
      audio: true,
      video: { facingMode: { ideal: 'user' } },
    });
  });

  it('asks a microphone for audio alone', () => {
    expect(constraintsFor('microphone', 'environment', false)).toEqual({
      audio: true,
      video: false,
    });
  });
});
