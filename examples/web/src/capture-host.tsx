/**
 * The demo host's capture dialog, driven by the host actions.
 *
 * A `HostActions.captureMedia` / `captureSignature` / `scanBarcode` implementation is a promise,
 * not a component, so the workspace asks this hook for one and mounts the returned dialog beside
 * the form. The dialog holds the reference panels from `@azx-pbc/axiom-web`; the panels produce
 * bytes and this file stores them through `media-store.ts`. A barcode has no bytes to store, so
 * that dialog offers the codes an equipment label carries and answers the promise with the one
 * the reader chose. Cancelling resolves `undefined`, which the adapter treats as "nothing was
 * captured" rather than as a write.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactElement, RefObject } from 'react';
import {
  MediaCapture,
  SignatureCapture,
  captureKinds,
  captureMessages,
  formCopy,
  useLocale,
} from '@azx-pbc/axiom-web';
import type {
  BarcodeScanRequest,
  CaptureMediaKind,
  MediaCaptureRequest,
  SignatureCaptureRequest,
} from '@azx-pbc/axiom-web';
import type { WireRecord } from '@azx-pbc/axiom-runtime';
import { storeCapturedMedia, storeSignatureImage } from './media-store';
import { scanCopyFor } from './scan-copy';

/** The equipment codes the demo dialog offers, as a site label carries them. */
export const BARCODE_PRESETS: readonly string[] = ['TRF-2026-0142', 'FRN-4471-A', 'PMP-0093-C'];

type Pending =
  | {
      readonly kind: 'media';
      readonly fieldId: string;
      readonly request: MediaCaptureRequest | undefined;
      readonly resolve: (reference: WireRecord | undefined) => void;
    }
  | {
      readonly kind: 'signature';
      readonly fieldId: string;
      readonly request: SignatureCaptureRequest | undefined;
      readonly resolve: (reference: WireRecord | undefined) => void;
    }
  | {
      readonly kind: 'barcode';
      readonly fieldId: string;
      readonly request: BarcodeScanRequest | undefined;
      readonly resolve: (code: string | undefined) => void;
    };

/** The ask functions and the dialog a workspace mounts while one is pending. */
export interface CaptureHost {
  readonly media: (
    fieldId: string,
    request?: MediaCaptureRequest,
  ) => Promise<WireRecord | undefined>;
  readonly signature: (
    fieldId: string,
    request?: SignatureCaptureRequest,
  ) => Promise<WireRecord | undefined>;
  readonly barcode: (fieldId: string, request?: BarcodeScanRequest) => Promise<string | undefined>;
  readonly dialog: ReactElement | null;
}

/**
 * One modal dialog's mount and close.
 *
 * A host dialog opens once, when it mounts, and closes through `dialog.close()` so the browser
 * runs its native close behaviour. The host restores focus after the pending action settles:
 * at the close itself the trigger can still be disabled and unable to receive the browser's
 * focus return. Both capture dialogs state the same mount and close here rather than once each.
 */
function useModalDialog(): {
  readonly ref: RefObject<HTMLDialogElement | null>;
  readonly close: () => void;
} {
  const ref = useRef<HTMLDialogElement | null>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return;
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    return () => {
      if (dialog.open && typeof dialog.close === 'function') dialog.close();
    };
  }, []);
  const close = (): void => {
    const dialog = ref.current;
    if (dialog !== null && dialog.open && typeof dialog.close === 'function') dialog.close();
  };
  return { ref, close };
}

/** The media and signature dialog, painted by the reference capture panels. */
function CaptureDialog({
  pending,
  onFinish,
}: {
  readonly pending: Exclude<Pending, { readonly kind: 'barcode' }>;
  readonly onFinish: (reference: WireRecord | undefined) => void;
}): ReactElement {
  const dialog = useModalDialog();

  const finish = (reference: WireRecord | undefined): void => {
    dialog.close();
    onFinish(reference);
  };

  const locale = useLocale();
  const messages = captureMessages(locale);
  const label = pending.request?.label ?? pending.fieldId;
  const mediaKind: CaptureMediaKind =
    pending.kind === 'media' &&
    pending.request?.accept !== undefined &&
    pending.request.accept.length > 0
      ? (captureKinds(pending.request.accept).find((kind) => kind !== 'file') ?? 'file')
      : 'file';
  const title =
    pending.kind === 'media' ? messages.mediaTitle(mediaKind, label) : messages.signatureTitle;
  return (
    <dialog
      ref={dialog.ref}
      className="capture-dialog"
      aria-labelledby="capture-dialog-title"
      data-capture-dialog={pending.kind}
      onCancel={(event) => {
        event.preventDefault();
        finish(undefined);
      }}
    >
      <h2 className="capture-dialog__title" id="capture-dialog-title">
        {title}
      </h2>
      {pending.kind === 'media' ? (
        <MediaCapture
          name={label}
          {...(pending.request?.accept === undefined ? {} : { accept: pending.request.accept })}
          {...(pending.request?.minBytes === undefined
            ? {}
            : { minBytes: pending.request.minBytes })}
          {...(pending.request?.maxBytes === undefined
            ? {}
            : { maxBytes: pending.request.maxBytes })}
          store={storeCapturedMedia}
          onCaptured={finish}
          onCancel={() => finish(undefined)}
        />
      ) : (
        <SignatureCapture
          name={label}
          description={messages.signatureIntro(label)}
          store={storeSignatureImage}
          onCaptured={finish}
          onCancel={() => finish(undefined)}
        />
      )}
    </dialog>
  );
}

/**
 * The barcode dialog: the codes an equipment label carries, and a code the reader types.
 *
 * The demo has no camera scanner, so the dialog is where a scan is decided: the presets are the
 * codes a site reader would find on the plant, and the custom entry covers a label none of them
 * names. Choosing a preset is the whole answer; typing a code answers the same question by hand.
 * Cancel and Escape both resolve `undefined`, which the control reads as the reader keeping the
 * code they already had.
 */
function BarcodeDialog({
  pending,
  onFinish,
}: {
  readonly pending: Extract<Pending, { readonly kind: 'barcode' }>;
  readonly onFinish: (code: string | undefined) => void;
}): ReactElement {
  const dialog = useModalDialog();
  const [preset, setPreset] = useState<string>(BARCODE_PRESETS[0] ?? '');
  const [custom, setCustom] = useState('');
  const locale = useLocale();
  const messages = captureMessages(locale);
  const form = formCopy(locale);
  const copy = scanCopyFor(locale);
  const label = pending.request?.label ?? pending.fieldId;
  // A typed code is an answer even while a preset is still selected: the reader who types is not
  // asked to clear a choice first, and one code leaves the dialog.
  const code = custom.trim() === '' ? preset : custom.trim();
  const finish = (answer: string | undefined): void => {
    dialog.close();
    onFinish(answer);
  };
  return (
    <dialog
      ref={dialog.ref}
      className="capture-dialog"
      aria-labelledby="capture-dialog-title"
      data-capture-dialog="barcode"
      onCancel={(event) => {
        event.preventDefault();
        finish(undefined);
      }}
    >
      <h2 className="capture-dialog__title" id="capture-dialog-title">
        {form.scanBarcode(label)}
      </h2>
      <p className="capture-dialog__hint">{copy.hint}</p>
      <fieldset className="capture-dialog__codes">
        <legend>{copy.presets}</legend>
        {BARCODE_PRESETS.map((candidate) => (
          <label key={candidate} className="capture-dialog__code">
            <input
              type="radio"
              name="barcode-preset"
              value={candidate}
              checked={custom.trim() === '' && preset === candidate}
              onChange={() => {
                setPreset(candidate);
                setCustom('');
              }}
            />
            <code>{candidate}</code>
          </label>
        ))}
      </fieldset>
      <label className="capture-dialog__custom">
        {copy.customCode}
        <input
          type="text"
          inputMode="text"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          value={custom}
          onChange={(event) => setCustom(event.currentTarget.value)}
        />
      </label>
      <div className="capture-dialog__actions">
        <button
          type="button"
          className="ax-button ax-button--secondary"
          onClick={() => finish(undefined)}
        >
          {messages.cancel}
        </button>
        <button
          type="button"
          className="ax-button"
          disabled={code === ''}
          onClick={() => finish(code)}
        >
          {copy.useCode}
        </button>
      </div>
    </dialog>
  );
}

/** The capture bridge a workspace holds for the lifetime of one record. */
export function useCaptureHost(): CaptureHost {
  const [pending, setPending] = useState<Pending | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const active = useRef<(() => void) | null>(null);

  useEffect(
    () => () => {
      active.current?.();
    },
    [],
  );

  useEffect(() => {
    if (pending !== null) return;
    const target = opener.current;
    opener.current = null;
    if (target === null) return;
    // A close effect can run before the renderer's promise continuation enables the trigger.
    // The next frame follows both updates; focusing only in `dialog.close()` is too early.
    const frame = window.requestAnimationFrame(() => {
      const activeElement = document.activeElement;
      const focusStayedOnPage =
        activeElement === null ||
        activeElement === document.body ||
        activeElement === document.documentElement;
      // A destination the reader chose before this frame is newer than the close. Only a focus
      // the close left on the page itself still belongs back on the opener.
      if (target.isConnected && focusStayedOnPage) target.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pending]);

  const start = useCallback(
    <T,>(
      signal: AbortSignal | undefined,
      build: (resolve: (value: T | undefined) => void) => Pending,
    ): Promise<T | undefined> => {
      if (signal?.aborted) return Promise.resolve(undefined);
      active.current?.();
      opener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      return new Promise<T | undefined>((resolve) => {
        let settled = false;
        let entry: Pending | undefined;
        const settle = (value: T | undefined): void => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', onAbort);
          if (active.current === cancel) active.current = null;
          setPending((current) => (current === entry ? null : current));
          resolve(value);
        };
        const onAbort = (): void => {
          settle(undefined);
        };
        const cancel = (): void => {
          settle(undefined);
        };
        entry = build(settle);
        active.current = cancel;
        signal?.addEventListener('abort', onAbort);
        setPending(entry);
      });
    },
    [],
  );

  const media = useCallback(
    (fieldId: string, request?: MediaCaptureRequest) =>
      start<WireRecord>(request?.signal, (resolve) => ({
        kind: 'media',
        fieldId,
        request,
        resolve,
      })),
    [start],
  );
  const signature = useCallback(
    (fieldId: string, request?: SignatureCaptureRequest) =>
      start<WireRecord>(request?.signal, (resolve) => ({
        kind: 'signature',
        fieldId,
        request,
        resolve,
      })),
    [start],
  );
  const barcode = useCallback(
    (fieldId: string, request?: BarcodeScanRequest) =>
      start<string>(request?.signal, (resolve) => ({
        kind: 'barcode',
        fieldId,
        request,
        resolve,
      })),
    [start],
  );

  const finish = (reference: WireRecord | undefined): void => {
    if (pending?.kind === 'media' || pending?.kind === 'signature') pending.resolve(reference);
  };
  const finishBarcode = (code: string | undefined): void => {
    if (pending?.kind === 'barcode') pending.resolve(code);
  };

  return {
    media,
    signature,
    barcode,
    dialog:
      pending === null ? null : pending.kind === 'barcode' ? (
        <BarcodeDialog pending={pending} onFinish={finishBarcode} />
      ) : (
        <CaptureDialog pending={pending} onFinish={finish} />
      ),
  };
}
