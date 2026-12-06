// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocaleContext, SignatureCapture, captureMessages } from '@azx-pbc/axiom-web';
import type { WireRecord } from '@azx-pbc/axiom-runtime';

/**
 * The signature pad's three paths and its refusals, without a browser canvas.
 *
 * jsdom has no 2D context and no encoder, so the platform boundary is doubled here: a recording
 * context and a `toBlob` that answers PNG bytes. That is enough to prove the state machine, the
 * keyboard alternative, and the fact that the component never stores; a real stroke and a real
 * PNG are Playwright's case.
 */

const MEDIA: WireRecord = {
  id: 'm_signature_1',
  sha256: 'b'.repeat(64),
  mime: 'image/png',
  byteSize: 512,
  tags: [],
  status: 'CAPTURED',
};

const originalGetContext = HTMLCanvasElement.prototype.getContext;
const originalToBlob = HTMLCanvasElement.prototype.toBlob;

const context = {
  setTransform: vi.fn(),
  clearRect: vi.fn(),
  fillRect: vi.fn(),
  fillText: vi.fn(),
  drawImage: vi.fn(),
  beginPath: vi.fn(),
  moveTo: vi.fn(),
  lineTo: vi.fn(),
  stroke: vi.fn(),
  closePath: vi.fn(),
  arc: vi.fn(),
  fill: vi.fn(),
  fillStyle: '',
  strokeStyle: '',
  font: '',
  textAlign: 'start',
  textBaseline: 'alphabetic',
} as unknown as CanvasRenderingContext2D;

beforeEach(() => {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: () => context,
  });
  Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
    configurable: true,
    value: (callback: BlobCallback) => callback(new Blob(['signature'], { type: 'image/png' })),
  });
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: () => 'blob:signature',
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: () => undefined,
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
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

/** One stroke whose movement exceeds the pad's minimum path length. */
function drawStroke(canvas: HTMLCanvasElement): void {
  Object.defineProperty(canvas, 'setPointerCapture', {
    configurable: true,
    value: () => undefined,
  });
  Object.defineProperty(canvas, 'releasePointerCapture', {
    configurable: true,
    value: () => undefined,
  });
  Object.defineProperty(canvas, 'hasPointerCapture', { configurable: true, value: () => false });
  fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10, pointerId: 1, buttons: 1 });
  for (const step of [30, 50, 70, 90]) {
    vi.advanceTimersByTime(20);
    fireEvent.pointerMove(canvas, { clientX: step, clientY: step, pointerId: 1, buttons: 1 });
  }
  fireEvent.pointerUp(canvas, { clientX: 90, clientY: 90, pointerId: 1, buttons: 0 });
}

describe('an empty pad', () => {
  it('refuses to produce a signature and says what to do instead', async () => {
    const store = vi.fn(async () => MEDIA);
    render(<SignatureCapture name="Signature" store={store} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use this signature' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Draw a longer stroke, or type your name instead.');
    expect(store).not.toHaveBeenCalled();
  });

  it('offers three modes, including the keyboard alternative', () => {
    render(<SignatureCapture name="Signature" store={async () => MEDIA} />);
    expect(screen.getByRole('radio', { name: 'Draw with your mouse or finger' })).not.toBeNull();
    expect(screen.getByRole('radio', { name: 'Type your name' })).not.toBeNull();
    expect(screen.getByRole('radio', { name: 'Upload an image of your signature' })).not.toBeNull();
  });
});

describe('a typed name', () => {
  it('renders the name into the canvas and stores the PNG the host returns', async () => {
    const store = vi.fn(async (_image: Blob) => MEDIA);
    const captured = vi.fn();
    render(<SignatureCapture name="Signature" store={store} onCaptured={captured} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Type your name' }));
    fireEvent.change(screen.getByLabelText('Type your full name'), {
      target: { value: 'Alex Morgan' },
    });
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Signature drawn.'));
    fireEvent.click(screen.getByRole('button', { name: 'Use this signature' }));
    await waitFor(() => expect(store).toHaveBeenCalledTimes(1));
    const blob = store.mock.calls[0]?.[0];
    expect(blob).toBeInstanceOf(Blob);
    expect(blob?.type).toBe('image/png');
    await waitFor(() => expect(captured).toHaveBeenCalledWith(MEDIA));
    expect(screen.getByRole('status').textContent).toBe('Signature saved.');
  });

  it('requires a name before it will use the pad', async () => {
    const store = vi.fn(async () => MEDIA);
    render(<SignatureCapture name="Signature" store={store} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Type your name' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use this signature' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Type your name before using it.');
    expect(store).not.toHaveBeenCalled();
  });
});

describe('an uploaded image', () => {
  it('draws the image into the canvas and stores it', async () => {
    class FakeImage {
      public naturalWidth = 100;
      public naturalHeight = 40;
      public onload: (() => void) | null = null;
      public onerror: (() => void) | null = null;
      public set src(_value: string) {
        this.onload?.();
      }
    }
    vi.stubGlobal('Image', FakeImage);
    const store = vi.fn(async () => MEDIA);
    render(<SignatureCapture name="Signature" store={store} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Upload an image of your signature' }));
    fireEvent.change(screen.getByLabelText('Choose an image of your signature'), {
      target: {
        files: [new File([new ArrayBuffer(64)], 'signature.png', { type: 'image/png' })],
      },
    });
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Signature drawn.'));
    fireEvent.click(screen.getByRole('button', { name: 'Use this signature' }));
    await waitFor(() => expect(store).toHaveBeenCalledTimes(1));
  });
});

describe('a host refusal', () => {
  it('paints the reason and keeps the pad usable', async () => {
    const store = vi.fn(async () => Promise.reject(new Error('the store is offline')));
    render(<SignatureCapture name="Signature" store={store} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Type your name' }));
    fireEvent.change(screen.getByLabelText('Type your full name'), {
      target: { value: 'Alex Morgan' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Use this signature' }));
    const alert = await screen.findByRole('alert');
    const paragraphs = alert.querySelectorAll('p');
    expect(paragraphs[0]?.textContent).toBe('The signature was not stored.');
    expect(paragraphs[1]?.textContent).toBe('the store is offline');
    expect(screen.getByRole('button', { name: 'Use this signature' })).not.toBeNull();
  });
});

describe('a press that a newer gesture supersedes', () => {
  it('stores one PNG when Use is pressed twice before the encoder answers', async () => {
    const encoders: BlobCallback[] = [];
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: (callback: BlobCallback) => {
        encoders.push(callback);
      },
    });
    const store = vi.fn(async () => MEDIA);
    const captured = vi.fn();
    render(<SignatureCapture name="Signature" store={store} onCaptured={captured} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Type your name' }));
    fireEvent.change(screen.getByLabelText('Type your full name'), {
      target: { value: 'Alex Morgan' },
    });
    const use = screen.getByRole('button', { name: 'Use this signature' });
    // Two presses in one task: the button has not repainted disabled yet, so only the synchronous
    // in-flight guard can keep the second press from starting a second store.
    act(() => {
      use.click();
      use.click();
    });
    expect(encoders).toHaveLength(1);
    await act(async () => {
      encoders[0]?.(new Blob(['signature'], { type: 'image/png' }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(store).toHaveBeenCalledTimes(1);
    expect(captured).toHaveBeenCalledTimes(1);
  });

  it('does not commit a signature abandoned by switching mode', async () => {
    const stored = Promise.withResolvers<WireRecord | undefined>();
    const signals: AbortSignal[] = [];
    const store = vi.fn((_image: Blob, signal: AbortSignal) => {
      signals.push(signal);
      return stored.promise;
    });
    const captured = vi.fn();
    render(<SignatureCapture name="Signature" store={store} onCaptured={captured} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Type your name' }));
    fireEvent.change(screen.getByLabelText('Type your full name'), {
      target: { value: 'Alex Morgan' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Use this signature' }));
    await waitFor(() => expect(store).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('radio', { name: 'Upload an image of your signature' }));
    await act(async () => {
      stored.resolve(MEDIA);
      await Promise.resolve();
    });
    expect(captured).not.toHaveBeenCalled();
    // The pad is the reader's new, empty surface: not a saved signature over a blank canvas.
    expect(screen.getByRole('status').textContent).toBe('Draw your signature above.');
    expect(signals[0]?.aborted).toBe(true);
  });

  it('does not store a signature cleared while its encoder is pending', async () => {
    const encoders: BlobCallback[] = [];
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: (callback: BlobCallback) => {
        encoders.push(callback);
      },
    });
    const store = vi.fn(async () => MEDIA);
    const captured = vi.fn();
    render(<SignatureCapture name="Signature" store={store} onCaptured={captured} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Type your name' }));
    fireEvent.change(screen.getByLabelText('Type your full name'), {
      target: { value: 'Alex Morgan' },
    });
    const use = screen.getByRole('button', { name: 'Use this signature' });
    const clear = screen.getByRole('button', { name: 'Clear' });

    // Both gestures arrive before the saving repaint disables Clear. The cleared canvas owns the
    // next answer, so the abandoned encoder must not reach the host.
    act(() => {
      use.click();
      clear.click();
    });
    expect(encoders).toHaveLength(1);
    await act(async () => {
      encoders[0]?.(new Blob(['signature'], { type: 'image/png' }));
      await Promise.resolve();
    });

    expect(store).not.toHaveBeenCalled();
    expect(captured).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe('Draw your signature above.');
  });

  it('does not commit a signature dismissed by cancel', async () => {
    const stored = Promise.withResolvers<WireRecord | undefined>();
    const signals: AbortSignal[] = [];
    const store = vi.fn((_image: Blob, signal: AbortSignal) => {
      signals.push(signal);
      return stored.promise;
    });
    const onCaptured = vi.fn();
    const onCancel = vi.fn();
    render(
      <SignatureCapture
        name="Signature"
        store={store}
        onCaptured={onCaptured}
        onCancel={onCancel}
      />,
    );
    fireEvent.click(screen.getByRole('radio', { name: 'Type your name' }));
    fireEvent.change(screen.getByLabelText('Type your full name'), {
      target: { value: 'Alex Morgan' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Use this signature' }));
    await waitFor(() => expect(store).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    await act(async () => {
      stored.resolve(MEDIA);
      await Promise.resolve();
    });
    expect(onCaptured).not.toHaveBeenCalled();
    expect(signals[0]?.aborted).toBe(true);
  });

  it('does not commit the old PNG after the reader edits the typed name', async () => {
    const stored = Promise.withResolvers<WireRecord | undefined>();
    const signals: AbortSignal[] = [];
    const store = vi.fn((_image: Blob, signal: AbortSignal) => {
      signals.push(signal);
      return stored.promise;
    });
    const captured = vi.fn();
    render(<SignatureCapture name="Signature" store={store} onCaptured={captured} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Type your name' }));
    const typed = screen.getByLabelText('Type your full name');
    fireEvent.change(typed, { target: { value: 'Alex Morgan' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use this signature' }));
    await waitFor(() => expect(store).toHaveBeenCalledTimes(1));

    fireEvent.change(typed, { target: { value: 'Alexandra Morgan' } });
    await act(async () => {
      stored.resolve(MEDIA);
      await Promise.resolve();
    });

    expect(captured).not.toHaveBeenCalled();
    expect(signals[0]?.aborted).toBe(true);
    expect(typed).toHaveProperty('value', 'Alexandra Morgan');
    expect(screen.getByRole('status').textContent).toBe('Signature drawn.');
    expect(screen.getByRole('button', { name: 'Use this signature' })).toHaveProperty(
      'disabled',
      false,
    );
  });

  it('does not commit the old PNG after the reader chooses a replacement image', async () => {
    class FakeImage {
      public naturalWidth = 100;
      public naturalHeight = 40;
      public onload: (() => void) | null = null;
      public onerror: (() => void) | null = null;
      public set src(_value: string) {
        this.onload?.();
      }
    }
    vi.stubGlobal('Image', FakeImage);
    const stored = Promise.withResolvers<WireRecord | undefined>();
    const signals: AbortSignal[] = [];
    const store = vi.fn((_image: Blob, signal: AbortSignal) => {
      signals.push(signal);
      return stored.promise;
    });
    const captured = vi.fn();
    render(<SignatureCapture name="Signature" store={store} onCaptured={captured} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Upload an image of your signature' }));
    const input = screen.getByLabelText('Choose an image of your signature');
    fireEvent.change(input, {
      target: { files: [new File(['first'], 'first.png', { type: 'image/png' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Use this signature' }));
    await waitFor(() => expect(store).toHaveBeenCalledTimes(1));

    fireEvent.change(input, {
      target: { files: [new File(['second'], 'second.png', { type: 'image/png' })] },
    });
    await act(async () => {
      stored.resolve(MEDIA);
      await Promise.resolve();
    });

    expect(captured).not.toHaveBeenCalled();
    expect(signals[0]?.aborted).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('Signature drawn.');
    expect(screen.getByRole('button', { name: 'Use this signature' })).toHaveProperty(
      'disabled',
      false,
    );
  });

  it('does not commit the old PNG after the reader starts new ink', async () => {
    vi.useFakeTimers();
    const stored = Promise.withResolvers<WireRecord | undefined>();
    const signals: AbortSignal[] = [];
    const store = vi.fn((_image: Blob, signal: AbortSignal) => {
      signals.push(signal);
      return stored.promise;
    });
    const captured = vi.fn();
    const { container } = render(
      <SignatureCapture name="Signature" store={store} onCaptured={captured} />,
    );
    const canvas = container.querySelector('canvas');
    if (canvas === null) throw new Error('the signature pad rendered no canvas');
    drawStroke(canvas);
    fireEvent.click(screen.getByRole('button', { name: 'Use this signature' }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(store).toHaveBeenCalledTimes(1);

    fireEvent.pointerDown(canvas, { clientX: 100, clientY: 100, pointerId: 2, buttons: 1 });
    await act(async () => {
      stored.resolve(MEDIA);
      await Promise.resolve();
    });

    expect(captured).not.toHaveBeenCalled();
    expect(signals[0]?.aborted).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('Signature drawn.');
    expect(screen.getByRole('button', { name: 'Use this signature' })).toHaveProperty(
      'disabled',
      false,
    );
  });

  it('stops the store request when the pad is left', async () => {
    const signals: AbortSignal[] = [];
    const store = vi.fn((_image: Blob, signal: AbortSignal): Promise<WireRecord | undefined> => {
      signals.push(signal);
      return new Promise<WireRecord | undefined>(() => undefined);
    });
    const { unmount } = render(<SignatureCapture name="Signature" store={store} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Type your name' }));
    fireEvent.change(screen.getByLabelText('Type your full name'), {
      target: { value: 'Alex Morgan' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Use this signature' }));
    await waitFor(() => expect(store).toHaveBeenCalledTimes(1));
    unmount();
    expect(signals[0]?.aborted).toBe(true);
  });
});

describe('clear', () => {
  it('returns the pad to the empty state and disables undo', async () => {
    render(<SignatureCapture name="Signature" store={async () => MEDIA} />);
    expect((screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Type your name' }));
    fireEvent.change(screen.getByLabelText('Type your full name'), {
      target: { value: 'Alex Morgan' },
    });
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Signature drawn.'));
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByRole('status').textContent).toBe('Draw your signature above.');
    expect((screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('signature copy externalization and unmount hygiene', () => {
  it('paints the required legend marker and non-image refusal from CaptureMessages', async () => {
    const french = captureMessages('fr');
    const { container } = render(
      <LocaleContext.Provider value="fr">
        <SignatureCapture name="Signature" required store={async () => MEDIA} />
      </LocaleContext.Provider>,
    );
    const legend = container.querySelector('legend.ax-signature__legend');
    expect(legend?.textContent).toBe(`Signature ${french.requiredMarker}`);
    expect(legend?.textContent).not.toContain('(required)');

    fireEvent.click(screen.getByRole('radio', { name: french.signatureModeUpload }));
    fireEvent.change(screen.getByLabelText(french.signatureUploadLabel), {
      target: {
        files: [new File([new ArrayBuffer(16)], 'notes.txt', { type: 'text/plain' })],
      },
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(french.signatureNotAnImage('notes.txt'));
    expect(alert.textContent).not.toContain('is not an image');
  });

  it('revokes a pending upload object URL when unmounted before the image loads', () => {
    const revoke = vi.fn();
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revoke,
    });
    class PendingImage {
      public naturalWidth = 100;
      public naturalHeight = 40;
      public onload: (() => void) | null = null;
      public onerror: (() => void) | null = null;
      public src = '';
    }
    vi.stubGlobal('Image', PendingImage);
    const { unmount } = render(<SignatureCapture name="Signature" store={async () => MEDIA} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Upload an image of your signature' }));
    fireEvent.change(screen.getByLabelText('Choose an image of your signature'), {
      target: {
        files: [new File([new ArrayBuffer(64)], 'signature.png', { type: 'image/png' })],
      },
    });
    unmount();
    expect(revoke).toHaveBeenCalledWith('blob:signature');
  });

  it('ignores a superseded upload whose image finishes loading after a newer selection', () => {
    let counter = 0;
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn(() => {
        counter += 1;
        return `blob:sig-${String(counter)}`;
      }),
    });
    const revoke = vi.fn();
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revoke,
    });
    vi.mocked(context.drawImage).mockClear();
    const loaded: {
      naturalWidth: number;
      naturalHeight: number;
      onload: (() => void) | null;
      onerror: (() => void) | null;
      src: string;
    }[] = [];
    class QueuedImage {
      public naturalWidth = 100;
      public naturalHeight = 40;
      public onload: (() => void) | null = null;
      public onerror: (() => void) | null = null;
      public src = '';
      constructor() {
        loaded.push(this);
      }
    }
    vi.stubGlobal('Image', QueuedImage);
    render(<SignatureCapture name="Signature" store={async () => MEDIA} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Upload an image of your signature' }));
    const input = screen.getByLabelText('Choose an image of your signature');
    fireEvent.change(input, {
      target: {
        files: [new File([new ArrayBuffer(64)], 'first.png', { type: 'image/png' })],
      },
    });
    fireEvent.change(input, {
      target: {
        files: [new File([new ArrayBuffer(64)], 'second.png', { type: 'image/png' })],
      },
    });
    expect(loaded).toHaveLength(2);
    // Second upload finishes first, then the superseded first upload fires onload late.
    loaded[1]?.onload?.();
    expect(context.drawImage).toHaveBeenCalledTimes(1);
    expect(context.drawImage).toHaveBeenLastCalledWith(
      loaded[1],
      expect.any(Number),
      expect.any(Number),
      expect.any(Number),
      expect.any(Number),
    );
    loaded[0]?.onload?.();
    expect(context.drawImage).toHaveBeenCalledTimes(1);
  });
});

describe('responsive canvas sizing and ink preservation across resize', () => {
  it('scales canvas width and 8:3 height to match a narrow container via ResizeObserver', () => {
    let resizeCallback: (() => void) | undefined;
    class MockResizeObserver {
      constructor(cb: () => void) {
        resizeCallback = cb;
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    const clientWidthSpy = vi
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockReturnValue(320);
    try {
      const { container } = render(
        <SignatureCapture name="Consent" store={async () => undefined} />,
      );
      const canvas = container.querySelector<HTMLCanvasElement>('canvas[data-signature-canvas]');
      expect(canvas).not.toBeNull();
      expect(canvas?.style.width).toBe('320px');
      expect(canvas?.style.height).toBe('120px');

      clientWidthSpy.mockReturnValue(240);
      act(() => {
        resizeCallback?.();
      });
      expect(canvas?.style.width).toBe('240px');
      expect(canvas?.style.height).toBe('90px');
    } finally {
      clientWidthSpy.mockRestore();
    }
  });

  it('preserves and rescales drawn ink across resize and keeps it storable and undoable', async () => {
    vi.useFakeTimers();
    let resizeCallback: (() => void) | undefined;
    class MockResizeObserver {
      constructor(cb: () => void) {
        resizeCallback = cb;
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    const clientWidthSpy = vi
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockReturnValue(400);
    const store = vi.fn(async () => MEDIA);
    try {
      const { container } = render(<SignatureCapture name="Consent" store={store} />);
      const canvas = container.querySelector<HTMLCanvasElement>('canvas[data-signature-canvas]');
      if (canvas === null) throw new Error('missing signature canvas');
      expect(canvas.style.width).toBe('400px');
      expect(canvas.style.height).toBe('150px');

      drawStroke(canvas);
      expect(screen.getByRole('status').textContent).toBe('Signature drawn.');

      vi.mocked(context.arc).mockClear();
      clientWidthSpy.mockReturnValue(200);
      act(() => {
        resizeCallback?.();
      });
      expect(canvas.style.width).toBe('200px');
      expect(canvas.style.height).toBe('75px');
      // Restored strokes are redrawn onto the resized canvas with coordinates scaled by 0.5.
      const redrawnArcs = vi.mocked(context.arc).mock.calls;
      expect(redrawnArcs.length).toBeGreaterThan(0);
      for (const [x, y] of redrawnArcs) {
        expect(x).toBeLessThanOrEqual(50);
        expect(y).toBeLessThanOrEqual(50);
      }

      // The restored stroke still passes the minimum-stroke check and stores a PNG.
      fireEvent.click(screen.getByRole('button', { name: 'Use this signature' }));
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(store).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('status').textContent).toBe('Signature saved.');
    } finally {
      clientWidthSpy.mockRestore();
    }
  });

  it('does not resurrect cleared ink on a subsequent resize', async () => {
    vi.useFakeTimers();
    let resizeCallback: (() => void) | undefined;
    class MockResizeObserver {
      constructor(cb: () => void) {
        resizeCallback = cb;
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    const clientWidthSpy = vi
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockReturnValue(400);
    const store = vi.fn(async () => MEDIA);
    try {
      const { container } = render(<SignatureCapture name="Consent" store={store} />);
      const canvas = container.querySelector<HTMLCanvasElement>('canvas[data-signature-canvas]');
      if (canvas === null) throw new Error('missing signature canvas');

      drawStroke(canvas);
      expect(screen.getByRole('status').textContent).toBe('Signature drawn.');

      fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
      expect(screen.getByRole('status').textContent).toBe('Draw your signature above.');

      vi.mocked(context.arc).mockClear();
      clientWidthSpy.mockReturnValue(240);
      act(() => {
        resizeCallback?.();
      });
      expect(canvas.style.width).toBe('240px');
      expect(vi.mocked(context.arc)).not.toHaveBeenCalled();
      expect(screen.getByRole('status').textContent).toBe('Draw your signature above.');
      expect((screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement).disabled).toBe(
        true,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Use this signature' }));
      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.getByRole('alert').textContent).toBe(
        'Draw a longer stroke, or type your name instead.',
      );
      expect(store).not.toHaveBeenCalled();
    } finally {
      clientWidthSpy.mockRestore();
    }
  });
});
