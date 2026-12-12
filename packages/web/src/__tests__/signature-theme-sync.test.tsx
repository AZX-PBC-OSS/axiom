// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SignatureCapture } from '@azx-pbc/axiom-web';
import type { WireRecord } from '@azx-pbc/axiom-runtime';
import { restoreProperty } from '../../../../test/support/properties.js';
import { drawSignatureStroke } from './signature-stroke.js';

/**
 * The pad follows the theme it is mounted in.
 *
 * `signature_pad` paints its own canvas, so the stylesheet's `background` on the element is not
 * what a reader sees: the fill the pad was constructed with is. A pad that keeps a white fill in a
 * dark form is both a bright rectangle and an accent ink at ~3:1, so the value has to be read from
 * the sheet — and re-read when the scheme changes under a mounted pad, without losing the strokes
 * the person has already drawn.
 *
 * jsdom has no 2D context, so the recording context below is the platform boundary and nothing
 * this repository owns: the assertions are about which fill the pad was given and whether a drawn
 * stroke still produces a signature afterwards.
 */

const STORED: WireRecord = {
  id: 'm_signature_theme',
  sha256: 'c'.repeat(64),
  mime: 'image/png',
  byteSize: 256,
  tags: [],
  status: 'CAPTURED',
};

interface Recording {
  readonly fills: string[];
  readonly texts: readonly { readonly text: string; readonly ink: string }[];
}

function recordingContext(record: Recording): CanvasRenderingContext2D {
  const context = {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    fillRect: () => {
      record.fills.push(String(context.fillStyle));
    },
    fillText: (text: string) => {
      (record.texts as { text: string; ink: string }[]).push({
        text,
        ink: String(context.fillStyle),
      });
    },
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
  };
  return context as unknown as CanvasRenderingContext2D;
}

const originalGetContext = Object.getOwnPropertyDescriptor(
  HTMLCanvasElement.prototype,
  'getContext',
);
const originalToBlob = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'toBlob');
const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  restoreProperty(HTMLCanvasElement.prototype, 'getContext', originalGetContext);
  restoreProperty(HTMLCanvasElement.prototype, 'toBlob', originalToBlob);
  restoreProperty(URL, 'createObjectURL', originalCreateObjectURL);
  restoreProperty(URL, 'revokeObjectURL', originalRevokeObjectURL);
});

/** A styled host: a scheme attribute and the inline tokens a host would state. */
function themedHost(scheme: 'light' | 'dark' | 'auto'): HTMLElement {
  const host = document.createElement('div');
  host.setAttribute('data-ax-scheme', scheme);
  host.style.setProperty('--ax-surface', scheme === 'dark' ? '#161618' : '#ffffff');
  host.style.setProperty('--ax-accent', scheme === 'dark' ? '#6d8bff' : '#2b5cff');
  document.body.append(host);
  return host;
}

/**
 * Applies a scheme change and resolves once every mutation observer watching `host` has run.
 *
 * The pad repaints from a `MutationObserver` over its ancestors, and the platform delivers those
 * callbacks in a microtask, in registration order. An observer registered here after the pad's is
 * therefore delivered after it, so its callback is proof the pad had its turn. Every attribute the
 * pad listens for is watched, so a change that restates a token rather than the scheme attribute
 * still gets a delivery. That is what makes post-unmount repaint silence falsifiable without a
 * wall-clock sleep, and the observer is always disconnected.
 */
async function changeScheme(host: HTMLElement, change: () => void): Promise<void> {
  const delivered = Promise.withResolvers<void>();
  const observer = new MutationObserver(() => {
    delivered.resolve();
  });
  observer.observe(host, { attributes: true });
  try {
    change();
    await delivered.promise;
  } finally {
    observer.disconnect();
  }
}

describe('the signature pad’s own fill', () => {
  it('fills with the surface the sheet declares rather than a hardcoded white', () => {
    const record: Recording = { fills: [], texts: [] };
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: () => recordingContext(record),
    });
    const host = themedHost('dark');
    render(<SignatureCapture name="Signature" store={async () => undefined} />, {
      container: host,
    });
    expect(record.fills.length).toBeGreaterThan(0);
    expect(new Set(record.fills)).toEqual(new Set(['#161618']));
  });

  it('re-fills with the new surface when the scheme changes, keeping the stroke', async () => {
    const record: Recording = { fills: [], texts: [] };
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: () => recordingContext(record),
    });
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: (callback: BlobCallback) => callback(new Blob(['signature'], { type: 'image/png' })),
    });
    const store = vi.fn(async () => STORED);
    const host = themedHost('dark');
    const { container } = render(<SignatureCapture name="Signature" store={store} />, {
      container: host,
    });
    const canvas = container.querySelector('canvas');
    if (canvas === null) throw new Error('the pad rendered no canvas');
    vi.useFakeTimers();
    try {
      drawSignatureStroke(canvas);
    } finally {
      vi.useRealTimers();
    }

    const beforeFlip = record.fills.length;
    await changeScheme(host, () => {
      host.setAttribute('data-ax-scheme', 'light');
      host.style.setProperty('--ax-surface', '#ffffff');
      host.style.setProperty('--ax-accent', '#2b5cff');
    });
    expect(record.fills.length).toBeGreaterThan(beforeFlip);
    expect(record.fills.at(-1)).toBe('#ffffff');

    // The stroke survived the re-fill: a pad that lost it would refuse to produce a signature.
    fireEvent.click(screen.getByRole('button', { name: 'Use this signature' }));
    await waitFor(() => {
      expect(store).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('re-fills when the system preference flips under an auto subtree', async () => {
    const record: Recording = { fills: [], texts: [] };
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: () => recordingContext(record),
    });
    const listeners = new Set<() => void>();
    const query = {
      matches: false,
      media: '(prefers-color-scheme: dark)',
      onchange: null,
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
      addListener: (listener: () => void) => listeners.add(listener),
      removeListener: (listener: () => void) => listeners.delete(listener),
      dispatchEvent: () => false,
    };
    vi.stubGlobal('matchMedia', () => query);

    const host = themedHost('auto');
    const { unmount } = render(
      <SignatureCapture name="Signature" store={async () => undefined} />,
      {
        container: host,
      },
    );
    expect(record.fills.at(-1)).toBe('#ffffff');

    // The system turns dark: no attribute changes, only the media query's answer.
    host.style.setProperty('--ax-surface', '#161618');
    query.matches = true;
    for (const listener of listeners) listener();
    await waitFor(() => {
      expect(record.fills.at(-1)).toBe('#161618');
    });

    unmount();
    expect(listeners.size).toBe(0);
  });

  it('stops watching the theme once the pad unmounts', async () => {
    const record: Recording = { fills: [], texts: [] };
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: () => recordingContext(record),
    });
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
    const host = themedHost('dark');
    const { unmount } = render(
      <SignatureCapture name="Signature" store={async () => undefined} />,
      {
        container: host,
      },
    );
    const beforeUnmount = record.fills.length;
    unmount();
    expect(disconnect).toHaveBeenCalledTimes(1);
    // The pad's observer is released with it, so the delivery that follows the change carries no
    // repaint. The barrier rules out a late fill rather than reading the count before delivery.
    await changeScheme(host, () => {
      host.setAttribute('data-ax-scheme', 'light');
      host.style.setProperty('--ax-surface', '#ffffff');
    });
    expect(record.fills.length).toBe(beforeUnmount);
  });

  it('re-draws an uploaded signature over the new surface when the scheme changes', async () => {
    const record: Recording = { fills: [], texts: [] };
    const context = recordingContext(record);
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: () => context,
    });
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: () => 'blob:signature-theme',
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: () => undefined,
    });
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
    const host = themedHost('dark');
    render(<SignatureCapture name="Signature" store={async () => undefined} />, {
      container: host,
    });
    fireEvent.click(screen.getByRole('radio', { name: 'Upload an image of your signature' }));
    fireEvent.change(screen.getByLabelText('Choose an image of your signature'), {
      target: {
        files: [new File(['signature'], 'signature.png', { type: 'image/png' })],
      },
    });
    await waitFor(() => {
      expect(context.drawImage).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('status').textContent).toBe('Signature drawn.');
    });

    await changeScheme(host, () => {
      host.setAttribute('data-ax-scheme', 'light');
      host.style.setProperty('--ax-surface', '#ffffff');
      host.style.setProperty('--ax-accent', '#2b5cff');
    });
    expect(record.fills.at(-1)).toBe('#ffffff');
    // The state still says an image is present, so the new fill must not be a blank canvas.
    expect(context.drawImage).toHaveBeenCalledTimes(2);
  });

  it('paints a typed name again in the new ink when the scheme changes', async () => {
    const record: Recording = { fills: [], texts: [] };
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: () => recordingContext(record),
    });
    const host = themedHost('dark');
    render(<SignatureCapture name="Signature" store={async () => undefined} />, {
      container: host,
    });
    fireEvent.click(screen.getByRole('radio', { name: 'Type your name' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Type your full name' }), {
      target: { value: 'Ada Lovelace' },
    });
    await waitFor(() => {
      expect(record.texts.at(-1)).toEqual({ text: 'Ada Lovelace', ink: '#6d8bff' });
    });

    await changeScheme(host, () => {
      host.setAttribute('data-ax-scheme', 'light');
      host.style.setProperty('--ax-surface', '#ffffff');
      host.style.setProperty('--ax-accent', '#2b5cff');
    });
    expect(record.texts.at(-1)).toEqual({ text: 'Ada Lovelace', ink: '#2b5cff' });
  });
});
