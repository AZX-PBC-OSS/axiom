// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MediaCapture } from '@azx-pbc/axiom-web';
import type { CapturePlatform, CaptureRecorder, CapturedMedia } from '@azx-pbc/axiom-web';
import { MIME_TYPE_PATTERN } from '@azx-pbc/axiom-runtime';
import type { WireRecord } from '@azx-pbc/axiom-runtime';
import { restoreProperty } from '../../../../test/support/properties.js';
import { resetCaptureMemory } from './capture-memory.js';

/**
 * The capture panel's lifetime: what it holds, and what it still owns after a render or an
 * unmount.
 *
 * Every case here drives the panel at its platform boundary the way the existing component suite
 * does, and these are the properties that suite does not state: the effect replay `StrictMode`
 * performs, a permission promise that resolves after the panel is gone, the number of times a
 * live preview is attached, and a recorder that fires `stop` in a later task as the browser's
 * own does.
 */

const MEDIA: WireRecord = {
  id: 'm_photo_1',
  sha256: 'a'.repeat(64),
  mime: 'image/png',
  byteSize: 2048,
  tags: [],
  status: 'CAPTURED',
};

const originalGetContext = Object.getOwnPropertyDescriptor(
  HTMLCanvasElement.prototype,
  'getContext',
);
const originalToBlob = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'toBlob');
const originalPlay = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'play');
const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');

function installStubs(options: {
  readonly play: () => Promise<void>;
  readonly toBlob?: (callback: BlobCallback) => void;
  readonly create?: (blob: Blob) => string;
}): void {
  const context = {
    drawImage: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    fillText: vi.fn(),
    setTransform: vi.fn(),
    fillStyle: '',
    font: '',
    textAlign: 'start',
    textBaseline: 'alphabetic',
  } as unknown as CanvasRenderingContext2D;
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: () => context,
  });
  Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
    configurable: true,
    value:
      options.toBlob ??
      ((callback: BlobCallback) => callback(new Blob(['photo'], { type: 'image/jpeg' }))),
  });
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: options.create ?? (() => 'blob:capture'),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: () => undefined,
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'play', {
    configurable: true,
    value: options.play,
  });
}

function restoreStubs(): void {
  restoreProperty(HTMLCanvasElement.prototype, 'getContext', originalGetContext);
  restoreProperty(HTMLCanvasElement.prototype, 'toBlob', originalToBlob);
  restoreProperty(HTMLMediaElement.prototype, 'play', originalPlay);
  restoreProperty(URL, 'createObjectURL', originalCreateObjectURL);
  restoreProperty(URL, 'revokeObjectURL', originalRevokeObjectURL);
}

interface FakeStream {
  readonly stream: MediaStream;
  readonly stops: readonly ReturnType<typeof vi.fn>[];
}

function fakeStream(): FakeStream {
  const stops = [vi.fn(), vi.fn()];
  const tracks = stops.map((stop) => ({ stop, kind: 'video' }));
  return {
    stream: {
      getTracks: () => tracks,
      getVideoTracks: () => tracks,
      getAudioTracks: () => [],
    } as unknown as MediaStream,
    stops,
  };
}

function platformWith(options: {
  readonly getUserMedia?: () => Promise<MediaStream>;
  readonly videoInputs?: number;
  readonly recorderMime?: (
    kind: 'audio' | 'video',
    accept?: readonly string[],
  ) => string | undefined;
  readonly createRecorder?: (stream: MediaStream, mimeType: string) => CaptureRecorder;
}): CapturePlatform {
  const videoInputs = options.videoInputs ?? 0;
  return {
    devices: true,
    getUserMedia:
      options.getUserMedia ?? (() => Promise.reject(new Error('unexpected device request'))),
    enumerateDevices: () =>
      Promise.resolve(
        Array.from({ length: videoInputs }, (_unused, index) => ({
          kind: 'videoinput',
          deviceId: `camera-${String(index)}`,
        })) as unknown as readonly MediaDeviceInfo[],
      ),
    recorderMime: options.recorderMime ?? (() => undefined),
    createRecorder:
      options.createRecorder ??
      (() => {
        throw new Error('no recorder');
      }),
  };
}

beforeEach(() => {
  resetCaptureMemory();
});

afterEach(() => {
  cleanup();
  restoreStubs();
});

describe('a panel mounted under StrictMode', () => {
  it('reaches the live preview, and keeps the stream it was granted', async () => {
    installStubs({ play: () => Promise.resolve() });
    const fake = fakeStream();
    render(
      <StrictMode>
        <MediaCapture
          name="Cover photo"
          accept={['image/*']}
          platform={platformWith({ getUserMedia: () => Promise.resolve(fake.stream) })}
          store={() => Promise.resolve(MEDIA)}
        />
      </StrictMode>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use camera' }));
    const video = await screen.findByLabelText('Live camera view');
    expect(video).not.toBeNull();
    for (const stop of fake.stops) expect(stop).not.toHaveBeenCalled();
  });
});

describe('a permission answer that arrives after the panel is gone', () => {
  it('stops the granted stream a camera switch acquired', async () => {
    installStubs({ play: () => Promise.resolve() });
    const first = fakeStream();
    const second = fakeStream();
    let answerSwitch: ((stream: MediaStream) => void) | undefined;
    let requests = 0;
    const platform = platformWith({
      getUserMedia: () => {
        requests += 1;
        if (requests === 1) return Promise.resolve(first.stream);
        return new Promise<MediaStream>((resolve) => {
          answerSwitch = resolve;
        });
      },
      videoInputs: 2,
    });
    const { unmount } = render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        platform={platform}
        store={() => Promise.resolve(MEDIA)}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use camera' }));
    const video = await screen.findByLabelText('Live camera view');
    fireEvent(video, new Event('loadedmetadata'));
    fireEvent.click(await screen.findByRole('button', { name: 'Switch camera' }));
    unmount();
    await act(async () => {
      answerSwitch?.(second.stream);
      await Promise.resolve();
    });
    for (const stop of second.stops) expect(stop).toHaveBeenCalled();
  });
});

describe('an attempt the reader abandoned', () => {
  it('releases a camera switch grant that arrives after the camera was stopped', async () => {
    installStubs({ play: () => Promise.resolve() });
    const first = fakeStream();
    const switched = fakeStream();
    const grant = Promise.withResolvers<MediaStream>();
    let requests = 0;
    const platform = platformWith({
      getUserMedia: () => {
        requests += 1;
        return requests === 1 ? Promise.resolve(first.stream) : grant.promise;
      },
      videoInputs: 2,
    });
    render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        platform={platform}
        store={() => Promise.resolve(MEDIA)}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use camera' }));
    await screen.findByLabelText('Live camera view');
    fireEvent.click(await screen.findByRole('button', { name: 'Switch camera' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop camera' }));
    await act(async () => {
      grant.resolve(switched.stream);
      await grant.promise;
    });
    // The panel is back to offering the device, and nothing from the abandoned grant is on screen.
    expect(screen.getByRole('button', { name: 'Use camera' })).not.toBeNull();
    expect(screen.queryByLabelText('Live camera view')).toBeNull();
    for (const stop of switched.stops) expect(stop).toHaveBeenCalled();
  });

  it('does not restore a preview released while the device count was pending', async () => {
    installStubs({ play: () => Promise.resolve() });
    const fake = fakeStream();
    const counted = Promise.withResolvers<readonly MediaDeviceInfo[]>();
    const platform: CapturePlatform = {
      devices: true,
      getUserMedia: () => Promise.resolve(fake.stream),
      enumerateDevices: () => counted.promise,
      recorderMime: () => undefined,
      createRecorder: () => {
        throw new Error('no recorder');
      },
    };
    const onCancel = vi.fn();
    render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        platform={platform}
        store={() => Promise.resolve(MEDIA)}
        onCancel={onCancel}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use camera' }));
    // The camera is open, but the panel is still requesting until the device count answers.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    await act(async () => {
      counted.resolve([]);
      await counted.promise;
    });
    expect(screen.getByRole('button', { name: 'Use camera' })).not.toBeNull();
    expect(screen.queryByLabelText('Live camera view')).toBeNull();
    for (const stop of fake.stops) expect(stop).toHaveBeenCalled();
  });

  it('does not commit a capture cancelled while the host was storing it', async () => {
    installStubs({ play: () => Promise.resolve() });
    const stored = Promise.withResolvers<WireRecord | undefined>();
    const signals: AbortSignal[] = [];
    const store = vi.fn((_media: CapturedMedia, signal: AbortSignal) => {
      signals.push(signal);
      return stored.promise;
    });
    const onCaptured = vi.fn();
    render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        platform={platformWith({})}
        store={store}
        onCaptured={onCaptured}
      />,
    );
    fireEvent.change(screen.getByLabelText('Choose a photo you already have'), {
      target: {
        files: [new File([new ArrayBuffer(8)], 'evidence.png', { type: 'image/png' })],
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Use this photo' }));
    await waitFor(() => expect(store).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await act(async () => {
      stored.resolve(MEDIA);
      await Promise.resolve();
    });
    expect(onCaptured).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Use camera' })).not.toBeNull();
    expect(screen.queryByText('Saved.')).toBeNull();
    // The upload belongs to a capture nobody will adopt, so the panel stops waiting on it.
    expect(signals[0]?.aborted).toBe(true);
  });

  it('stops the live camera when a chosen file replaces its preview', async () => {
    installStubs({ play: () => Promise.resolve() });
    const fake = fakeStream();
    render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        platform={platformWith({ getUserMedia: () => Promise.resolve(fake.stream) })}
        store={() => Promise.resolve(MEDIA)}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use camera' }));
    await screen.findByLabelText('Live camera view');

    fireEvent.change(screen.getByLabelText('Choose a photo you already have'), {
      target: {
        files: [new File([new ArrayBuffer(8)], 'evidence.png', { type: 'image/png' })],
      },
    });

    expect(await screen.findByRole('button', { name: 'Use this photo' })).not.toBeNull();
    expect(screen.queryByLabelText('Live camera view')).toBeNull();
    for (const stop of fake.stops) expect(stop).toHaveBeenCalled();
  });

  it('stops a permission grant that arrives after a chosen file replaced the request', async () => {
    installStubs({ play: () => Promise.resolve() });
    const fake = fakeStream();
    const grant = Promise.withResolvers<MediaStream>();
    render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        platform={platformWith({ getUserMedia: () => grant.promise })}
        store={() => Promise.resolve(MEDIA)}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use camera' }));
    fireEvent.change(screen.getByLabelText('Choose a photo you already have'), {
      target: {
        files: [new File([new ArrayBuffer(8)], 'evidence.png', { type: 'image/png' })],
      },
    });
    expect(await screen.findByRole('button', { name: 'Use this photo' })).not.toBeNull();

    await act(async () => {
      grant.resolve(fake.stream);
      await grant.promise;
    });

    expect(screen.getByRole('button', { name: 'Use this photo' })).not.toBeNull();
    expect(screen.queryByLabelText('Live camera view')).toBeNull();
    for (const stop of fake.stops) expect(stop).toHaveBeenCalled();
  });

  it('stores one capture when Use is pressed twice before the host answers', async () => {
    installStubs({ play: () => Promise.resolve() });
    const stored = Promise.withResolvers<WireRecord | undefined>();
    const store = vi.fn(() => stored.promise);
    const captured = vi.fn();
    render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        platform={platformWith({})}
        store={store}
        onCaptured={captured}
      />,
    );
    fireEvent.change(screen.getByLabelText('Choose a photo you already have'), {
      target: {
        files: [new File([new ArrayBuffer(8)], 'evidence.png', { type: 'image/png' })],
      },
    });
    const use = await screen.findByRole('button', { name: 'Use this photo' });

    // Both presses arrive in one task, before the saving repaint can disable the button.
    act(() => {
      use.click();
      use.click();
    });
    expect(store).toHaveBeenCalledTimes(1);
    await act(async () => {
      stored.resolve(MEDIA);
      await Promise.resolve();
    });
    expect(captured).toHaveBeenCalledTimes(1);
  });

  it('stops a store request when the panel is left', async () => {
    installStubs({ play: () => Promise.resolve() });
    const signals: AbortSignal[] = [];
    const store = vi.fn(
      (_media: CapturedMedia, signal: AbortSignal): Promise<WireRecord | undefined> => {
        signals.push(signal);
        return new Promise<WireRecord | undefined>(() => undefined);
      },
    );
    const { unmount } = render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        platform={platformWith({})}
        store={store}
      />,
    );
    fireEvent.change(screen.getByLabelText('Choose a photo you already have'), {
      target: {
        files: [new File([new ArrayBuffer(8)], 'evidence.png', { type: 'image/png' })],
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Use this photo' }));
    await waitFor(() => expect(store).toHaveBeenCalledTimes(1));
    unmount();
    expect(signals[0]?.aborted).toBe(true);
  });
});

describe('a photo encoder that answers after the panel is gone', () => {
  it('keeps neither the stream nor an object URL for the encoder’s bytes', async () => {
    let answerEncode: BlobCallback | undefined;
    const create = vi.fn(() => 'blob:capture');
    installStubs({
      play: () => Promise.resolve(),
      toBlob: (callback: BlobCallback) => {
        answerEncode = callback;
      },
      create,
    });
    const fake = fakeStream();
    const { unmount } = render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        platform={platformWith({ getUserMedia: () => Promise.resolve(fake.stream) })}
        store={() => Promise.resolve(MEDIA)}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use camera' }));
    const video = await screen.findByLabelText('Live camera view');
    fireEvent(video, new Event('loadedmetadata'));
    fireEvent.click(await screen.findByRole('button', { name: 'Take photo' }));
    unmount();
    await act(async () => {
      answerEncode?.(new Blob(['photo'], { type: 'image/jpeg' }));
      await Promise.resolve();
    });
    // An abandoned encoder never becomes a preview, so no object URL is created for it at all.
    expect(create).not.toHaveBeenCalled();
    for (const stop of fake.stops) expect(stop).toHaveBeenCalled();
  });
});

describe('a live source the declaration cannot admit', () => {
  it('stores a recording whose media type carries a codecs parameter', async () => {
    installStubs({ play: () => Promise.resolve() });
    const fake = fakeStream();
    const store = vi.fn<(media: CapturedMedia) => Promise<WireRecord | undefined>>(() =>
      Promise.resolve(MEDIA),
    );
    let state: 'inactive' | 'recording' | 'paused' = 'inactive';
    let recorder: CaptureRecorder | undefined;
    const build = (): CaptureRecorder => {
      const built: CaptureRecorder = {
        // What `RECORDER_CANDIDATES.audio[0]` asks for, and what Chrome answers.
        mimeType: 'audio/webm;codecs=opus',
        get state() {
          return state;
        },
        ondataavailable: null,
        onstop: null,
        onerror: null,
        start: () => {
          state = 'recording';
        },
        stop: () => {
          state = 'inactive';
          built.onstop?.(new Event('stop'));
        },
      };
      recorder = built;
      return built;
    };
    const createRecorder = vi.fn(build);
    render(
      <MediaCapture
        name="Voice note"
        accept={['audio/webm']}
        platform={platformWith({
          getUserMedia: () => Promise.resolve(fake.stream),
          recorderMime: () => 'audio/webm;codecs=opus',
          createRecorder,
        })}
        store={store}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use microphone' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Start recording' }));
    recorder?.ondataavailable?.({
      data: new Blob(['audio'], { type: 'audio/webm;codecs=opus' }),
    } as BlobEvent);
    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use this recording' }));
    expect(store).toHaveBeenCalledTimes(1);
    expect(createRecorder).toHaveBeenCalledWith(fake.stream, 'audio/webm;codecs=opus');
    const captured = store.mock.calls[0]?.[0];
    expect(captured?.mime).toBe('audio/webm');
    expect(MIME_TYPE_PATTERN.test(captured?.mime ?? '')).toBe(true);
  });

  it('offers no camera for a declaration that admits only PNG', () => {
    installStubs({ play: () => Promise.resolve() });
    render(
      <MediaCapture
        name="Receipt"
        accept={['image/png']}
        platform={platformWith({ getUserMedia: () => Promise.resolve(fakeStream().stream) })}
        store={() => Promise.resolve(MEDIA)}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Use camera' })).toBeNull();
    expect(screen.getByLabelText('Choose a photo you already have')).not.toBeNull();
  });

  it('offers no recorder when the platform only supports a type accept refuses', () => {
    installStubs({ play: () => Promise.resolve() });
    render(
      <MediaCapture
        name="Clip"
        accept={['.mp4']}
        platform={platformWith({
          getUserMedia: () => Promise.resolve(fakeStream().stream),
          recorderMime: () => 'video/webm;codecs=vp9',
        })}
        store={() => Promise.resolve(MEDIA)}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Use camera and microphone' })).toBeNull();
    expect(screen.getByLabelText('Choose a video you already have')).not.toBeNull();
  });
});

describe('a preview across an unrelated render', () => {
  it('attaches the live stream to the element once, not once per render', async () => {
    const play = vi.fn(() => Promise.resolve());
    installStubs({ play });
    const fake = fakeStream();
    render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        platform={platformWith({ getUserMedia: () => Promise.resolve(fake.stream) })}
        store={() => Promise.resolve(MEDIA)}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use camera' }));
    const video = await screen.findByLabelText('Live camera view');
    expect(play).toHaveBeenCalledTimes(1);
    // A metadata event is a state change the video element itself causes; it must not restart
    // the preview it is already playing.
    fireEvent(video, new Event('loadedmetadata'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('does not re-attach or re-call play across recording timer ticks', async () => {
    const play = vi.fn(() => Promise.resolve());
    installStubs({ play });
    const fake = fakeStream();
    let state: 'inactive' | 'recording' | 'paused' = 'inactive';
    const build = (): CaptureRecorder => {
      const built: CaptureRecorder = {
        mimeType: 'video/webm;codecs=vp9',
        get state() {
          return state;
        },
        ondataavailable: null,
        onstop: null,
        onerror: null,
        start: () => {
          state = 'recording';
        },
        stop: () => {
          state = 'inactive';
          queueMicrotask(() => built.onstop?.(new Event('stop')));
        },
      };
      return built;
    };
    render(
      <MediaCapture
        name="Site video"
        accept={['video/*']}
        platform={platformWith({
          getUserMedia: () => Promise.resolve(fake.stream),
          recorderMime: () => 'video/webm;codecs=vp9',
          createRecorder: build,
        })}
        store={() => Promise.resolve(MEDIA)}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use camera and microphone' }));
    await screen.findByLabelText('Live video preview');
    expect(play).toHaveBeenCalledTimes(1);
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Start recording' }));
      const callsAfterStart = play.mock.calls.length;
      act(() => {
        vi.advanceTimersByTime(1500);
      });
      expect(screen.getByText('Recording · 0:01')).not.toBeNull();
      expect(play).toHaveBeenCalledTimes(callsAfterStart);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a recording that crosses the declared byte limit', () => {
  it('keeps the byte-limit refusal on screen when the recorder stops in a later task', async () => {
    installStubs({ play: () => Promise.resolve() });
    const fake = fakeStream();
    let state: 'inactive' | 'recording' | 'paused' = 'inactive';
    let recorder: CaptureRecorder | undefined;
    const build = (): CaptureRecorder => {
      const built: CaptureRecorder = {
        mimeType: 'audio/webm',
        get state() {
          return state;
        },
        ondataavailable: null,
        onstop: null,
        onerror: null,
        start: () => {
          state = 'recording';
        },
        // The browser fires `stop` from a queued task, never inside `stop()`.
        stop: () => {
          state = 'inactive';
          queueMicrotask(() => built.onstop?.(new Event('stop')));
        },
      };
      recorder = built;
      return built;
    };
    render(
      <MediaCapture
        name="Voice note"
        accept={['audio/*']}
        maxBytes={4}
        platform={platformWith({
          getUserMedia: () => Promise.resolve(fake.stream),
          recorderMime: () => 'audio/webm',
          createRecorder: build,
        })}
        store={() => Promise.resolve(MEDIA)}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use microphone' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Start recording' }));
    recorder?.ondataavailable?.({
      data: new Blob(['too much'], { type: 'audio/webm' }),
    } as BlobEvent);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The limit is 4 B');
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByRole('alert').textContent).toContain('The limit is 4 B');
  });
});
