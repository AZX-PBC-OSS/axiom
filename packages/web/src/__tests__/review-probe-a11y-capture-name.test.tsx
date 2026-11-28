// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MediaCapture } from '@azx-pbc/axiom-web';
import type { CapturePlatform } from '@azx-pbc/axiom-web';
import type { WireRecord } from '@azx-pbc/axiom-runtime';
import { resetCaptureMemory } from './capture-memory.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

beforeEach(() => {
  resetCaptureMemory();
});

/**
 * Probe: the live camera preview's accessible name, in the capture panel's copy table.
 *
 * `MediaCapture` takes a host `CaptureMessages` table for every sentence it states, which is how a
 * host renders the panel in its own language. The live preview is the one name the panel writes
 * itself. A name that is a literal in the component is a sentence no host can localise, in a
 * package that ships nine locales.
 */

const MEDIA: WireRecord = {
  id: 'm_photo_1',
  sha256: 'a'.repeat(64),
  mime: 'image/png',
  byteSize: 2048,
  tags: [],
  status: 'CAPTURED',
};

/** The copy table the panel resolves its sentences from, as the emitted module states it. */
const COPY_MODULE = readFileSync(
  path.resolve(process.cwd(), 'packages/web/dist/capture/copy.js'),
  'utf8',
);

interface FakeStream {
  readonly stream: MediaStream;
}

function fakeStream(): FakeStream {
  const tracks = [{ stop: vi.fn(), kind: 'video' }];
  const stream = {
    getTracks: () => tracks,
    getVideoTracks: () => tracks,
    getAudioTracks: () => [],
  } as unknown as MediaStream;
  return { stream };
}

function platformWith(getUserMedia: () => Promise<MediaStream>): CapturePlatform {
  return {
    devices: true,
    getUserMedia,
    enumerateDevices: () => Promise.resolve([]),
    recorderMime: () => undefined,
    createRecorder: () => {
      throw new Error('no recorder in this probe');
    },
  };
}

describe("the live preview's accessible name", () => {
  it('is a sentence the host copy table can state', async () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const originalToBlob = HTMLCanvasElement.prototype.toBlob;
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: () => ({ drawImage: vi.fn(), clearRect: vi.fn() }),
    });
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: (callback: BlobCallback) => {
        callback(new Blob(['photo'], { type: 'image/jpeg' }));
      },
    });
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: () => 'blob:capture',
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: () => undefined,
    });
    const fake = fakeStream();
    render(
      <MediaCapture
        name="Cover photo"
        accept={['image/*']}
        platform={platformWith(async () => fake.stream)}
        store={async () => MEDIA}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use camera' }));
    const preview = await screen.findByLabelText(/live/i);
    const name = preview.getAttribute('aria-label') ?? '';
    expect(name).not.toBe('');
    // The panel states every other sentence from `captureMessages()`, so the live preview's name
    // must be one of the sentences that table can produce.
    expect(COPY_MODULE, `"${name}" is not in the capture copy table`).toContain(name);
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: originalGetContext,
    });
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: originalToBlob,
    });
    Reflect.deleteProperty(URL, 'createObjectURL');
    Reflect.deleteProperty(URL, 'revokeObjectURL');
  });
});
