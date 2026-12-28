// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { LocaleContext } from '@azx-pbc/axiom-web';
import type { CapturedMedia } from '@azx-pbc/axiom-web';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { useState } from 'react';
import { BARCODE_PRESETS, useCaptureHost } from '../capture-host';
import { storeCapturedMedia } from '../media-store';

/**
 * The demo host's capture dialogs and the store behind them.
 *
 * The dialog is host UI, so these cases drive it as a reader would: the codes an equipment label
 * carries, a code typed by hand, and the cancel that leaves the code the reader already had. The
 * media store is the other half: its upload is bounded and cancellable, so a capture the reader
 * abandoned stops waiting rather than running on unobserved. The promise is the contract with the
 * renderer, so every case reads the answer it settles with.
 */

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** One page with a media trigger, the answer it settled with, and the mounted dialog. */
function MediaProbe(): ReactElement {
  const host = useCaptureHost();
  const [answer, setAnswer] = useState<string>('none');
  return (
    <>
      <button
        type="button"
        onClick={() => {
          void host
            .media('f_photo', { label: 'Cover photo', accept: ['image/*'] })
            .then((media) => {
              setAnswer(media === undefined ? 'none' : String(media['id']));
            });
        }}
      >
        Capture
      </button>
      <output data-testid="answer">{answer}</output>
      {host.dialog}
    </>
  );
}

/** One page with a scan trigger, the answer it settled with, and the mounted dialog. */
function ScanProbe({ locale }: { readonly locale?: string }): ReactElement {
  const host = useCaptureHost();
  const [answer, setAnswer] = useState<string>('none');
  return (
    <LocaleContext.Provider value={locale}>
      <button
        type="button"
        onClick={() => {
          void host.barcode('f_asset_code', { label: 'Asset barcode' }).then((code) => {
            setAnswer(code ?? 'none');
          });
        }}
      >
        Scan
      </button>
      <output data-testid="answer">{answer}</output>
      {host.dialog}
    </LocaleContext.Provider>
  );
}

function openDialog(locale?: string): HTMLElement {
  render(<ScanProbe {...(locale === undefined ? {} : { locale })} />);
  fireEvent.click(screen.getByRole('button', { name: 'Scan' }));
  return screen.getByRole('dialog');
}

function capturedEvidence(): CapturedMedia {
  return {
    blob: new Blob([new ArrayBuffer(8)], { type: 'image/png' }),
    name: 'evidence.png',
    mime: 'image/png',
    source: 'files',
  };
}

/** A transport that never answers on its own, so only the caller's signal can end the wait. */
function stallingFetch(): ReturnType<typeof vi.fn> {
  return vi.fn(
    (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('the request was aborted', 'AbortError'));
        });
      }),
  );
}

describe('the demo media store', () => {
  it('stops waiting when the capture itself is cancelled', async () => {
    vi.stubGlobal('fetch', stallingFetch());
    const controller = new AbortController();
    const upload = storeCapturedMedia(capturedEvidence(), controller.signal);
    const refusal = expect(upload).rejects.toThrow(
      /evidence\.png was not uploaded because the capture was closed/u,
    );
    controller.abort();
    await refusal;
  });

  it('gives up in words when the server does not confirm the bytes', async () => {
    vi.stubGlobal('fetch', stallingFetch());
    // The real deadline is fifteen seconds; reaching the same branch through a shorter platform
    // timer keeps the case fast without changing which code answers.
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(20));

    await expect(
      storeCapturedMedia(capturedEvidence(), new AbortController().signal),
    ).rejects.toThrow(/did not confirm evidence\.png/u);
  });

  it('reports the deadline when response headers arrive but the reference body stalls', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            init?.signal?.addEventListener('abort', () => {
              controller.error(new DOMException('the response was aborted', 'AbortError'));
            });
          },
        });
        return Promise.resolve(new Response(body, { status: 200 }));
      }),
    );
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(20));

    await expect(
      storeCapturedMedia(capturedEvidence(), new AbortController().signal),
    ).rejects.toThrow(/did not confirm evidence\.png/u);
  });

  it('releases an unread response body when the media store answers an HTTP error', async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{}'));
      },
      cancel() {
        cancelled = true;
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() => Promise.resolve(new Response(body, { status: 503 }))),
    );

    await expect(
      storeCapturedMedia(capturedEvidence(), new AbortController().signal),
    ).rejects.toThrow('the media store answered 503');
    expect(cancelled).toBe(true);
  });
});

/** One page wired to trigger media, signature, or barcode captures with an explicit signal. */
function SignalCaptureHarness({
  kind,
  signal,
  onSettled,
}: {
  readonly kind: 'media' | 'signature' | 'barcode';
  readonly signal: AbortSignal;
  readonly onSettled: (value: unknown) => void;
}): ReactElement {
  const host = useCaptureHost();
  return (
    <>
      <button
        type="button"
        onClick={() => {
          const pending =
            kind === 'media'
              ? host.media('f_photo', { label: 'Cover photo', accept: ['image/*'], signal })
              : kind === 'signature'
                ? host.signature('f_sig', { label: 'Consent signature', signal })
                : host.barcode('f_asset_code', { label: 'Asset barcode', signal });
          void pending.then(onSettled);
        }}
      >
        Start capture
      </button>
      {host.dialog}
    </>
  );
}

describe('the capture dialog', () => {
  it('aborts the upload when the dialog closes while the server is storing', async () => {
    const signals: (AbortSignal | undefined)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        signals.push(init?.signal ?? undefined);
        return new Promise<Response>(() => undefined);
      }),
    );
    render(<MediaProbe />);
    fireEvent.click(screen.getByRole('button', { name: 'Capture' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Choose a photo you already have'), {
      target: {
        files: [new File([new ArrayBuffer(8)], 'evidence.png', { type: 'image/png' })],
      },
    });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Use this photo' }));
    await waitFor(() => expect(signals).toHaveLength(1));
    expect(signals[0]?.aborted).toBe(false);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The dialog is gone, so the upload it started is cancelled rather than left running for a
    // reference nobody will adopt.
    expect(signals[0]?.aborted).toBe(true);
    expect(screen.getByTestId('answer').textContent).toBe('none');
  });

  it.each(['media', 'signature', 'barcode'] as const)(
    'dismisses a pending %s dialog, settles undefined, and removes its abort listener when the request signal aborts',
    async (kind) => {
      const controller = new AbortController();
      const addSpy = vi.spyOn(controller.signal, 'addEventListener');
      const removeSpy = vi.spyOn(controller.signal, 'removeEventListener');
      const settled = vi.fn<(value: unknown) => void>();

      render(<SignalCaptureHarness kind={kind} signal={controller.signal} onSettled={settled} />);
      fireEvent.click(screen.getByRole('button', { name: 'Start capture' }));
      expect(await screen.findByRole('dialog')).toBeDefined();
      expect(addSpy).toHaveBeenCalledTimes(1);

      controller.abort();

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(settled).toHaveBeenCalledWith(undefined);
      });
      expect(removeSpy).toHaveBeenCalledTimes(1);
      expect(removeSpy.mock.calls[0]?.[0]).toBe('abort');
      expect(removeSpy.mock.calls[0]?.[1]).toBe(addSpy.mock.calls[0]?.[1]);
    },
  );

  it('resolves undefined without opening the dialog when the request signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const addSpy = vi.spyOn(controller.signal, 'addEventListener');
    const settled = vi.fn<(value: unknown) => void>();

    render(<SignalCaptureHarness kind="media" signal={controller.signal} onSettled={settled} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start capture' }));

    await waitFor(() => {
      expect(settled).toHaveBeenCalledWith(undefined);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(addSpy).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: 'confirm',
      expected: BARCODE_PRESETS[0],
      exit: (dialog: HTMLElement) => {
        fireEvent.click(within(dialog).getByRole('button', { name: 'Use this code' }));
      },
    },
    {
      name: 'cancel',
      expected: undefined,
      exit: (dialog: HTMLElement) => {
        fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      },
    },
    {
      name: 'unmount',
      expected: undefined,
      exit: (_dialog: HTMLElement, unmount: () => void) => {
        unmount();
      },
    },
  ] as const)('removes its abort listener on $name', async ({ expected, exit }) => {
    const controller = new AbortController();
    const addSpy = vi.spyOn(controller.signal, 'addEventListener');
    const removeSpy = vi.spyOn(controller.signal, 'removeEventListener');
    const settled = vi.fn<(value: unknown) => void>();

    const view = render(
      <SignalCaptureHarness kind="barcode" signal={controller.signal} onSettled={settled} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Start capture' }));
    const dialog = await screen.findByRole('dialog');
    exit(dialog, view.unmount);

    await waitFor(() => expect(settled).toHaveBeenCalledWith(expected));
    expect(removeSpy).toHaveBeenCalledTimes(1);
    expect(removeSpy.mock.calls[0]?.[0]).toBe('abort');
    expect(removeSpy.mock.calls[0]?.[1]).toBe(addSpy.mock.calls[0]?.[1]);
  });
});

describe('the barcode dialog', () => {
  it('names the field it reads for, in the renderer’s own sentence', () => {
    const dialog = openDialog();
    expect(within(dialog).getByRole('heading', { name: 'Scan barcode for Asset barcode' })).toBe(
      screen.getByRole('heading', { level: 2 }),
    );
    // The heading is the dialog's name, so a second `aria-label` would be a competing sentence.
    expect(dialog.getAttribute('aria-labelledby')).toBe('capture-dialog-title');
    expect(dialog.getAttribute('aria-label')).toBeNull();
    // The preset codes are a labelled group, so a reader hears what the choices are before them.
    expect(within(dialog).getByRole('group', { name: 'Equipment labels' })).toBeDefined();
    for (const code of BARCODE_PRESETS) {
      expect(within(dialog).getByRole('radio', { name: code })).toBeDefined();
    }
  });

  it('answers with the preset the reader chooses', async () => {
    const dialog = openDialog();
    fireEvent.click(within(dialog).getByRole('radio', { name: 'FRN-4471-A' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this code' }));

    await waitFor(() => {
      expect(screen.getByTestId('answer').textContent).toBe('FRN-4471-A');
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('answers with a code the reader types, without clearing the choice first', async () => {
    const dialog = openDialog();
    fireEvent.change(within(dialog).getByLabelText('Code from the label'), {
      target: { value: 'CUSTOM-777' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this code' }));

    await waitFor(() => {
      expect(screen.getByTestId('answer').textContent).toBe('CUSTOM-777');
    });
  });

  it('answers with a preset chosen after typing a custom code', async () => {
    const dialog = openDialog();
    fireEvent.change(within(dialog).getByLabelText('Code from the label'), {
      target: { value: 'CUSTOM-777' },
    });
    fireEvent.click(within(dialog).getByRole('radio', { name: 'FRN-4471-A' }));

    expect(within(dialog).getByRole('radio', { name: 'FRN-4471-A' })).toHaveProperty(
      'checked',
      true,
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this code' }));
    await waitFor(() => {
      expect(screen.getByTestId('answer').textContent).toBe('FRN-4471-A');
    });
  });

  it('cancels with no code, which the renderer reads as the reader keeping theirs', () => {
    const dialog = openDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('answer').textContent).toBe('none');
  });

  it('speaks the page’s language, from the trigger sentence to the cancel', () => {
    const dialog = openDialog('es');
    expect(within(dialog).getByRole('heading', { level: 2 }).textContent).toBe(
      'Escanear el código de barras de Asset barcode',
    );
    expect(within(dialog).getByLabelText('Código de la etiqueta')).toBeDefined();
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toBeDefined();
  });

  it('whitespace in the custom entry is not a code', async () => {
    const dialog = openDialog();
    fireEvent.change(within(dialog).getByLabelText('Code from the label'), {
      target: { value: '   ' },
    });
    // The preset still stands: a blank entry does not erase the choice the reader made.
    expect(within(dialog).getByRole('radio', { name: 'TRF-2026-0142' })).toHaveProperty(
      'checked',
      true,
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this code' }));
    await waitFor(() => {
      expect(screen.getByTestId('answer').textContent).toBe('TRF-2026-0142');
    });
  });
});
