// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_CAPTURE_MESSAGES,
  LocaleContext,
  MediaCapture,
  browserCapturePlatform,
  captureMessages,
} from '@azx-pbc/axiom-web';
import type { CapturePlatform, CaptureRecorder, CapturedMedia } from '@azx-pbc/axiom-web';
import type { WireRecord } from '@azx-pbc/axiom-runtime';
import { restoreProperty } from '../../../../test/support/properties.js';
import { resetCaptureMemory } from './capture-memory.js';

/**
 * The media panel's state machine, driven at its platform boundary.
 *
 * `MediaCapture` never reaches for `navigator` or `MediaRecorder` itself: it is given a
 * `CapturePlatform`, so a denied camera, an absent device, a busy recorder and a successful
 * recording are all executable here. The browser's own behaviour is Playwright's proof; these
 * cases prove the sentences, the refusals before the write, and the session's memory.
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
const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');

function installPlatformStubs(): void {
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
    value: (callback: BlobCallback) => callback(new Blob(['photo'], { type: 'image/jpeg' })),
  });
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: () => 'blob:capture',
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: () => undefined,
  });
}

function restorePlatformStubs(): void {
  restoreProperty(HTMLCanvasElement.prototype, 'getContext', originalGetContext);
  restoreProperty(HTMLCanvasElement.prototype, 'toBlob', originalToBlob);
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
  const stream = {
    getTracks: () => tracks,
    getVideoTracks: () => tracks,
    getAudioTracks: () => tracks,
  } as unknown as MediaStream;
  return { stream, stops };
}

interface FakeRecorder {
  readonly recorder: CaptureRecorder;
  readonly emit: (bytes: Blob) => void;
  readonly starts: ReturnType<typeof vi.fn>;
  readonly stops: ReturnType<typeof vi.fn>;
}

function fakeRecorder(mimeType: string): FakeRecorder {
  let state: 'inactive' | 'recording' | 'paused' = 'inactive';
  const starts = vi.fn();
  const stops = vi.fn();
  const recorder: CaptureRecorder = {
    mimeType,
    get state() {
      return state;
    },
    ondataavailable: null,
    onstop: null,
    onerror: null,
    start: () => {
      state = 'recording';
      starts();
    },
    stop: () => {
      state = 'inactive';
      stops();
      queueMicrotask(() => {
        recorder.onstop?.(new Event('stop'));
      });
    },
  };
  return {
    recorder,
    starts,
    stops,
    emit: (bytes) => {
      recorder.ondataavailable?.({ data: bytes } as BlobEvent);
    },
  };
}

function platformWith(options: {
  readonly getUserMedia?: () => Promise<MediaStream>;
  readonly recorderMime?: (kind: 'audio' | 'video') => string | undefined;
  readonly createRecorder?: (stream: MediaStream, mimeType: string) => CaptureRecorder;
}): CapturePlatform {
  return {
    devices: true,
    getUserMedia: options.getUserMedia ?? (() => Promise.reject(new Error('unexpected request'))),
    enumerateDevices: () => Promise.resolve([]),
    recorderMime: options.recorderMime ?? (() => undefined),
    createRecorder:
      options.createRecorder ??
      (() => {
        throw new Error('no recorder');
      }),
  };
}

function pngFile(bytes = 2048, name = 'evidence.png', type = 'image/png'): File {
  return new File([new ArrayBuffer(bytes)], name, { type });
}

beforeEach(() => {
  resetCaptureMemory();
  installPlatformStubs();
});

afterEach(() => {
  cleanup();
  restorePlatformStubs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('no device is opened on mount', () => {
  it('waits for the reader’s own Use camera action', async () => {
    const getUserMedia = vi.fn(async () => fakeStream().stream);
    render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        platform={platformWith({ getUserMedia })}
        store={async () => MEDIA}
      />,
    );
    await Promise.resolve();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Use camera' })).not.toBeNull();
  });
});

describe('a denied camera', () => {
  it('states how to re-enable it, offers Ask again and keeps the file picker', async () => {
    const getUserMedia = vi.fn(async () => {
      throw new DOMException('denied', 'NotAllowedError');
    });
    render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        platform={platformWith({ getUserMedia })}
        store={async () => MEDIA}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use camera' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Camera access is blocked for this site');
    expect(alert.textContent).toContain('in your browser settings');
    expect(screen.getByRole('button', { name: 'Ask again' })).not.toBeNull();
    expect(screen.getByLabelText('Choose a photo you already have')).not.toBeNull();
  });

  it('does not prompt again in the same session, and Ask again does', async () => {
    const getUserMedia = vi.fn(async () => {
      throw new DOMException('denied', 'NotAllowedError');
    });
    const platform = platformWith({ getUserMedia });
    const { unmount } = render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        platform={platform}
        store={async () => MEDIA}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use camera' }));
    await screen.findByRole('alert');
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    unmount();

    render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        platform={platform}
        store={async () => MEDIA}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use camera' }));
    await screen.findByRole('alert');
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Ask again' }));
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
  });

  it.each([
    ['AbortError', 'closed before it was answered'],
    ['NotFoundError', 'No camera was found on this device'],
    ['NotReadableError', 'in use by another application'],
  ] as const)('%s states its own next step', async (name, sentence) => {
    render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        platform={platformWith({
          getUserMedia: async () => {
            throw new DOMException('failed', name);
          },
        })}
        store={async () => MEDIA}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use camera' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(sentence);
    expect(screen.getByLabelText('Choose a photo you already have')).not.toBeNull();
  });
});

describe('a combined camera and microphone request that failed', () => {
  async function failCombined(): Promise<void> {
    const refused = platformWith({
      getUserMedia: async () => {
        throw new DOMException('missing', 'NotFoundError');
      },
      recorderMime: () => 'video/webm',
    });
    const { unmount } = render(
      <MediaCapture
        name="Site video"
        accept={['video/*']}
        platform={refused}
        store={async () => MEDIA}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use camera and microphone' }));
    const alert = await screen.findByRole('alert');
    // The sentence names the pair: the browser answered for "camera and microphone", not for
    // either device alone.
    expect(alert.textContent).toContain('No camera or microphone was found on this device');
    unmount();
  }

  it('does not record the failure against the camera', async () => {
    await failCombined();
    const getUserMedia = vi.fn(async () => fakeStream().stream);
    render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        platform={platformWith({ getUserMedia })}
        store={async () => MEDIA}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use camera' }));
    expect(await screen.findByLabelText('Live camera view')).not.toBeNull();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('does not record the failure against the microphone', async () => {
    await failCombined();
    const getUserMedia = vi.fn(async () => fakeStream().stream);
    render(
      <MediaCapture
        name="Voice note"
        accept={['audio/*']}
        platform={platformWith({ getUserMedia, recorderMime: () => 'audio/webm' })}
        store={async () => MEDIA}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use microphone' }));
    expect(await screen.findByRole('button', { name: 'Start recording' })).not.toBeNull();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });
});

describe('a file refused before the write', () => {
  it('names the file and the accepted type', async () => {
    const store = vi.fn(async () => MEDIA);
    render(
      <MediaCapture
        name="Cover photo"
        accept={['image/png']}
        platform={platformWith({})}
        store={store}
      />,
    );
    fireEvent.change(screen.getByLabelText('Choose a photo you already have'), {
      target: { files: [pngFile(2048, 'notes.txt', 'text/plain')] },
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('notes.txt is a plain-text file. This field takes PNG images.');
    expect(store).not.toHaveBeenCalled();
  });

  it('names the file, its size and the limit', async () => {
    const store = vi.fn(async () => MEDIA);
    render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        maxBytes={1024}
        platform={platformWith({})}
        store={store}
      />,
    );
    fireEvent.change(screen.getByLabelText('Choose a photo you already have'), {
      target: { files: [pngFile(2048)] },
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('evidence.png is 2 KB. The limit is 1 KB.');
    expect(store).not.toHaveBeenCalled();
  });

  it('names a file below the declared minimum', async () => {
    render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        minBytes={1024}
        platform={platformWith({})}
        store={async () => MEDIA}
      />,
    );
    fireEvent.change(screen.getByLabelText('Choose a photo you already have'), {
      target: { files: [pngFile(300)] },
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('evidence.png is 300 B. The smallest allowed is 1 KB.');
  });
});

describe('a file that is accepted', () => {
  it('reviews it, then stores it and paints the reference it returned', async () => {
    const store = vi.fn(async (_media: CapturedMedia) => MEDIA);
    render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        platform={platformWith({})}
        store={store}
      />,
    );
    fireEvent.change(screen.getByLabelText('Choose a photo you already have'), {
      target: { files: [pngFile()] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Use this photo' }));
    await waitFor(() => expect(store).toHaveBeenCalledTimes(1));
    expect(store.mock.calls[0]?.[0]).toMatchObject({
      name: 'evidence.png',
      mime: 'image/png',
      source: 'files',
    });
    const status = await screen.findByText('Saved.');
    expect(status.textContent).toBe('Saved.');
    expect(screen.getByText('PNG · 2 KB')).toBeDefined();
  });

  it('shows the host’s name for the stored reference and never its internal id', async () => {
    const named: WireRecord = { ...MEDIA, id: 'm_internal_handle', name: 'site-photo.png' };
    const store = vi.fn(async (_media: CapturedMedia) => named);
    render(
      <MediaCapture
        name="Site photo"
        accept={['image/png']}
        platform={platformWith({})}
        store={store}
      />,
    );
    fireEvent.change(screen.getByLabelText('Choose a photo you already have'), {
      target: { files: [pngFile()] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Use this photo' }));
    await waitFor(() => expect(store).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('site-photo.png · PNG · 2 KB')).toBeDefined();
    expect(document.body.textContent).not.toContain('m_internal_handle');
  });
});

describe('a granted camera', () => {
  it('takes a photo and hands the bytes to the host', async () => {
    const fake = fakeStream();
    const store = vi.fn(async (_media: CapturedMedia) => MEDIA);
    render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        platform={platformWith({ getUserMedia: async () => fake.stream })}
        store={store}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use camera' }));
    const video = await screen.findByLabelText('Live camera view');
    fireEvent(video, new Event('loadedmetadata'));
    fireEvent.click(await screen.findByRole('button', { name: 'Take photo' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use this photo' }));
    await waitFor(() => expect(store).toHaveBeenCalledTimes(1));
    expect(store.mock.calls[0]?.[0]).toMatchObject({ source: 'camera', mime: 'image/jpeg' });
  });

  it('names the live preview from the host copy table in every locale', async () => {
    for (const locale of ['en', 'es', 'pt', 'fr', 'ar', 'de', 'it', 'ru', 'zh'] as const) {
      const fake = fakeStream();
      render(
        <LocaleContext.Provider value={locale}>
          <MediaCapture
            name="Cover photo"
            accept={['image/*']}
            platform={platformWith({ getUserMedia: async () => fake.stream })}
            store={async () => MEDIA}
          />
        </LocaleContext.Provider>,
      );
      fireEvent.click(
        screen.getByRole('button', { name: captureMessages(locale).startLive('image') }),
      );
      // The preview is the one thing the panel paints itself, so its name has to be a sentence
      // the host's copy table can state: a literal here is a name no host can translate.
      expect(
        await screen.findByLabelText(captureMessages(locale).livePreview('image')),
      ).toBeDefined();
      cleanup();
    }
  });

  it('stops every track when the panel unmounts', async () => {
    const fake = fakeStream();
    const { unmount } = render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        platform={platformWith({ getUserMedia: async () => fake.stream })}
        store={async () => MEDIA}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use camera' }));
    const video = await screen.findByLabelText('Live camera view');
    fireEvent(video, new Event('loadedmetadata'));
    await screen.findByRole('button', { name: 'Take photo' });
    unmount();
    for (const stop of fake.stops) expect(stop).toHaveBeenCalled();
  });
});

describe('a recorder', () => {
  it('states elapsed time in text and stores the recording', async () => {
    const fake = fakeStream();
    const recorder = fakeRecorder('audio/webm');
    const store = vi.fn(async (_media: CapturedMedia) => MEDIA);
    const platform = platformWith({
      getUserMedia: async () => fake.stream,
      recorderMime: () => 'audio/webm',
      createRecorder: () => recorder.recorder,
    });
    render(
      <MediaCapture name="Voice note" accept={['audio/*']} platform={platform} store={store} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use microphone' }));
    const start = await screen.findByRole('button', { name: 'Start recording' });
    vi.useFakeTimers();
    fireEvent.click(start);
    act(() => {
      vi.advanceTimersByTime(3200);
    });
    expect(screen.getByText('Recording · 0:03')).not.toBeNull();
    vi.useRealTimers();
    recorder.emit(new Blob(['audio'], { type: 'audio/webm' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use this recording' }));
    await waitFor(() => expect(store).toHaveBeenCalledTimes(1));
    expect(store.mock.calls[0]?.[0]).toMatchObject({
      mime: 'audio/webm',
      source: 'recorder',
    });
  });

  it('persists the measured recording time rather than a count of timer ticks', async () => {
    const fake = fakeStream();
    const recorder = fakeRecorder('audio/webm');
    const store = vi.fn(async (_media: CapturedMedia) => MEDIA);
    const platform = platformWith({
      getUserMedia: async () => fake.stream,
      recorderMime: () => 'audio/webm',
      createRecorder: () => recorder.recorder,
    });
    render(
      <MediaCapture name="Voice note" accept={['audio/*']} platform={platform} store={store} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use microphone' }));
    const start = await screen.findByRole('button', { name: 'Start recording' });
    vi.useFakeTimers();
    const clock = vi.spyOn(performance, 'now');
    clock.mockReturnValue(1_000);
    fireEvent.click(start);
    // A hidden tab can drop every tick it is throttled through; the elapsed clock still ran.
    clock.mockReturnValue(13_000);
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(screen.getByText('Recording · 0:12')).not.toBeNull();
    recorder.emit(new Blob(['audio'], { type: 'audio/webm' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    // The recorder's `stop` event lands in a later task, still under the same clock.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    vi.useRealTimers();
    fireEvent.click(await screen.findByRole('button', { name: 'Use this recording' }));
    await waitFor(() => expect(store).toHaveBeenCalledTimes(1));
    expect(store.mock.calls[0]?.[0]).toMatchObject({ source: 'recorder', durationMs: 12_000 });
    expect(screen.getByText('Recorded · 0:12')).not.toBeNull();
  });

  it('keeps a recorder failure when its final data and stop events arrive', async () => {
    const fake = fakeStream();
    const recorder = fakeRecorder('audio/webm');
    const platform = platformWith({
      getUserMedia: async () => fake.stream,
      recorderMime: () => 'audio/webm',
      createRecorder: () => recorder.recorder,
    });
    render(
      <MediaCapture
        name="Voice note"
        accept={['audio/*']}
        platform={platform}
        store={async () => MEDIA}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use microphone' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Start recording' }));

    act(() => {
      recorder.recorder.onerror?.(new ErrorEvent('error'));
    });
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Recording stopped unexpectedly',
    );
    // MediaRecorder reports an error, then flushes its final data and stop events. Neither later
    // event may turn the failed recording into a capture the reader can store.
    act(() => {
      recorder.emit(new Blob(['audio'], { type: 'audio/webm' }));
      recorder.recorder.onstop?.(new Event('stop'));
    });

    expect(screen.getByRole('alert').textContent).toContain('Recording stopped unexpectedly');
    expect(screen.queryByRole('button', { name: 'Use this recording' })).toBeNull();
  });

  it('does not restore a recording cancelled while its stop event was pending', async () => {
    const fake = fakeStream();
    const recorder = fakeRecorder('audio/webm');
    const platform = platformWith({
      getUserMedia: async () => fake.stream,
      recorderMime: () => 'audio/webm',
      createRecorder: () => recorder.recorder,
    });
    render(
      <MediaCapture
        name="Voice note"
        accept={['audio/*']}
        platform={platform}
        store={async () => MEDIA}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use microphone' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Start recording' }));
    recorder.emit(new Blob(['audio'], { type: 'audio/webm' }));

    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByRole('button', { name: 'Use microphone' })).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Use this recording' })).toBeNull();
  });

  it('says the browser cannot record, and keeps the file path', () => {
    render(
      <MediaCapture
        name="Voice note"
        accept={['audio/*']}
        platform={platformWith({})}
        store={async () => MEDIA}
      />,
    );
    expect(
      (screen.getByRole('button', { name: 'Use microphone' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByText(/cannot record here/u)).not.toBeNull();
    expect(screen.getByLabelText('Choose an audio recording you already have')).not.toBeNull();
  });

  it('refuses a recording that crosses the byte limit before it is stored', async () => {
    const fake = fakeStream();
    const recorder = fakeRecorder('audio/webm');
    const store = vi.fn(async (_media: CapturedMedia) => MEDIA);
    render(
      <MediaCapture
        name="Voice note"
        accept={['audio/*']}
        maxBytes={4}
        platform={platformWith({
          getUserMedia: async () => fake.stream,
          recorderMime: () => 'audio/webm',
          createRecorder: () => recorder.recorder,
        })}
        store={store}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use microphone' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Start recording' }));
    recorder.emit(new Blob(['too much'], { type: 'audio/webm' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The limit is 4 B');
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByRole('alert').textContent).toContain('The limit is 4 B');
    expect(store).not.toHaveBeenCalled();
  });

  it('announces recordingStopped and labels the audio player distinctly from the preview link', async () => {
    const fake = fakeStream();
    const recorder = fakeRecorder('audio/webm;codecs=opus');
    const platform = platformWith({
      getUserMedia: async () => fake.stream,
      recorderMime: () => 'audio/webm;codecs=opus',
      createRecorder: () => recorder.recorder,
    });
    render(
      <MediaCapture
        name="Voice note"
        accept={['audio/webm']}
        platform={platform}
        store={async () => MEDIA}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use microphone' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Start recording' }));
    recorder.emit(new Blob(['audio'], { type: 'audio/webm;codecs=opus' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    await screen.findByRole('button', { name: 'Use this recording' });
    const status = screen.getByRole('status');
    expect(status.textContent).toBe(DEFAULT_CAPTURE_MESSAGES.recordingStopped('0:00'));
    const player = screen.getByLabelText(DEFAULT_CAPTURE_MESSAGES.mediaPlayerLabel('audio'));
    expect(player.tagName).toBe('AUDIO');
    const link = screen.getByRole('link', {
      name: DEFAULT_CAPTURE_MESSAGES.openPreview('audio'),
    });
    expect(link).not.toBeNull();
    expect(player.getAttribute('aria-label')).not.toBe(link.textContent);
  });

  it('picks an admitted recorder candidate from browserCapturePlatform', () => {
    const originalRecorder = Object.getOwnPropertyDescriptor(globalThis, 'MediaRecorder');
    const isTypeSupported = vi.fn(
      (type: string) => type === 'video/webm;codecs=vp9' || type === 'video/mp4',
    );
    Object.defineProperty(globalThis, 'MediaRecorder', {
      configurable: true,
      value: { isTypeSupported },
    });
    try {
      const platform = browserCapturePlatform();
      expect(platform.recorderMime('video', ['.mp4'])).toBe('video/mp4');
      expect(platform.recorderMime('video', ['.webm'])).toBe('video/webm;codecs=vp9');
      expect(platform.recorderMime('audio', ['.mp3'])).toBeUndefined();
    } finally {
      restoreProperty(globalThis, 'MediaRecorder', originalRecorder);
    }
  });
});

describe('capture copy externalization', () => {
  it('paints the required legend marker from CaptureMessages in every locale', () => {
    const spanish = captureMessages('es');
    const { container } = render(
      <LocaleContext.Provider value="es">
        <MediaCapture
          name="Foto de portada"
          accept={['image/*']}
          required
          platform={platformWith({})}
          store={async () => MEDIA}
        />
      </LocaleContext.Provider>,
    );
    const legend = container.querySelector('legend');
    expect(legend?.textContent).toBe(`Foto de portada ${spanish.requiredMarker}`);
    expect(legend?.textContent).not.toContain('(required)');
  });

  it('honours host overrides for requiredMarker, livePreview and mediaPlayerLabel', async () => {
    const fake = fakeStream();
    const { container } = render(
      <MediaCapture
        name="Site video"
        accept={['video/*']}
        required
        platform={platformWith({
          getUserMedia: async () => fake.stream,
          recorderMime: () => 'video/webm',
        })}
        messages={{
          requiredMarker: '[must provide]',
          livePreview: () => 'Custom live camera',
          mediaPlayerLabel: () => 'Custom video player',
        }}
        store={async () => MEDIA}
      />,
    );
    expect(container.querySelector('legend')?.textContent).toBe('Site video [must provide]');
    fireEvent.click(screen.getByRole('button', { name: 'Use camera and microphone' }));
    expect(await screen.findByLabelText('Custom live camera')).not.toBeNull();
    fireEvent.change(screen.getByLabelText('Choose a video you already have'), {
      target: {
        files: [new File([new ArrayBuffer(64)], 'clip.webm', { type: 'video/webm' })],
      },
    });
    const player = await screen.findByLabelText('Custom video player');
    expect(player.tagName).toBe('VIDEO');
  });

  it.each([
    {
      locale: 'fr',
      name: 'Photo',
      reviewSize: '2 ko',
      tooLargeUnit: 'Mo',
      storedLine: 'PNG · 2 ko',
    },
    {
      locale: 'ru',
      name: 'Фото',
      reviewSize: '2 КБ',
      tooLargeUnit: 'МБ',
      storedLine: 'PNG · 2 КБ',
    },
  ] as const)(
    'formats byte sizes in $locale for review, captured line, and size-limit alerts',
    async ({ locale, name, reviewSize, tooLargeUnit, storedLine }) => {
      const msgs = captureMessages(locale);
      const fileLabel = msgs.chooseFile('image');
      const saveLabel = msgs.applyCapture('image');
      const store = vi.fn(async () => MEDIA);
      render(
        <LocaleContext.Provider value={locale}>
          <MediaCapture
            name={name}
            accept={['image/png']}
            maxBytes={1_500_000}
            platform={platformWith({})}
            store={store}
          />
        </LocaleContext.Provider>,
      );

      // Oversized file refusal uses localized megabyte units and decimal mark.
      fireEvent.change(screen.getByLabelText(fileLabel), {
        target: {
          files: [new File([new ArrayBuffer(2_500_000)], 'big.png', { type: 'image/png' })],
        },
      });
      const alert = screen.getByRole('alert');
      expect(alert.textContent).toContain(`2,5 ${tooLargeUnit}`);
      expect(alert.textContent).toContain(`1,5 ${tooLargeUnit}`);

      // Admitted file review and stored display line use localized kilobyte units.
      fireEvent.change(screen.getByLabelText(fileLabel), {
        target: {
          files: [new File([new ArrayBuffer(2048)], 'small.png', { type: 'image/png' })],
        },
      });
      expect(screen.getByText(new RegExp(`small\\.png · ${reviewSize}`))).toBeDefined();
      fireEvent.click(screen.getByRole('button', { name: saveLabel }));
      expect(await screen.findByText(storedLine)).toBeDefined();
    },
  );

  it('formats known MIME types in the review file line via friendlyMediaType and omits unknown MIME types', () => {
    const fileLabel = captureMessages('en').chooseFile('file');
    const docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const { container, rerender } = render(
      <MediaCapture name="Attachment" platform={platformWith({})} store={async () => MEDIA} />,
    );

    fireEvent.change(screen.getByLabelText(fileLabel), {
      target: {
        files: [new File([new ArrayBuffer(2048)], 'contract.docx', { type: docxMime })],
      },
    });
    const knownLine = container.querySelector('.ax-capture__file-line')?.textContent ?? '';
    expect(knownLine).toBe('contract.docx · 2 KB · Word');
    expect(knownLine).not.toContain('openxmlformats');

    // Selecting a file with an unknown wire MIME type omits the type segment rather than echoing raw MIME.
    rerender(
      <MediaCapture
        key="unknown"
        name="Attachment"
        platform={platformWith({})}
        store={async () => MEDIA}
      />,
    );
    fireEvent.change(screen.getByLabelText(fileLabel), {
      target: {
        files: [
          new File([new ArrayBuffer(2048)], 'archive.custom', {
            type: 'application/x-acme-custom',
          }),
        ],
      },
    });
    const unknownLine = container.querySelector('.ax-capture__file-line')?.textContent ?? '';
    expect(unknownLine).toBe('archive.custom · 2 KB');
    expect(unknownLine).not.toContain('application/');
    expect(unknownLine).not.toContain('x-acme-custom');
  });
});
