/**
 * The demo host's capture dialog, driven by the two host actions.
 *
 * A `HostActions.captureMedia` / `captureSignature` implementation is a promise, not a component,
 * so the workspace asks this hook for one and mounts the returned dialog beside the form. The
 * dialog holds the reference panels from `@azx-pbc/axiom-web`; the panels produce bytes and this
 * file stores them through `media-store.ts`. Cancelling resolves `undefined`, which the adapter
 * treats as "nothing was captured" rather than as a write.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import {
  MediaCapture,
  SignatureCapture,
  captureKinds,
  captureMessages,
  useLocale,
} from '@azx-pbc/axiom-web';
import type {
  CaptureMediaKind,
  MediaCaptureRequest,
  SignatureCaptureRequest,
} from '@azx-pbc/axiom-web';
import type { WireRecord } from '@azx-pbc/axiom-runtime';
import { storeCapturedMedia, storeSignatureImage } from './media-store';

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
    };

/** The two ask functions and the dialog a workspace mounts while either is pending. */
export interface CaptureHost {
  readonly media: (
    fieldId: string,
    request?: MediaCaptureRequest,
  ) => Promise<WireRecord | undefined>;
  readonly signature: (
    fieldId: string,
    request?: SignatureCaptureRequest,
  ) => Promise<WireRecord | undefined>;
  readonly dialog: ReactElement | null;
}

/** Open a modal dialog once, and keep the browser's focus return when it closes. */
function CaptureDialog({
  pending,
  onFinish,
}: {
  readonly pending: Pending;
  readonly onFinish: (reference: WireRecord | undefined) => void;
}): ReactElement {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }, []);

  const finish = (reference: WireRecord | undefined): void => {
    const dialog = dialogRef.current;
    if (dialog !== null && dialog.open && typeof dialog.close === 'function') {
      // `close()` is what returns focus to the button that opened the panel.
      dialog.close();
    }
    onFinish(reference);
  };

  const messages = captureMessages(useLocale());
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
      ref={dialogRef}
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

/** The capture bridge a workspace holds for the lifetime of one record. */
export function useCaptureHost(): CaptureHost {
  const [pending, setPending] = useState<Pending | null>(null);

  const media = useCallback(
    (fieldId: string, request?: MediaCaptureRequest) =>
      new Promise<WireRecord | undefined>((resolve) => {
        setPending({ kind: 'media', fieldId, request, resolve });
      }),
    [],
  );
  const signature = useCallback(
    (fieldId: string, request?: SignatureCaptureRequest) =>
      new Promise<WireRecord | undefined>((resolve) => {
        setPending({ kind: 'signature', fieldId, request, resolve });
      }),
    [],
  );

  const finish = (reference: WireRecord | undefined): void => {
    const current = pending;
    setPending(null);
    current?.resolve(reference);
  };

  return {
    media,
    signature,
    dialog: pending === null ? null : <CaptureDialog pending={pending} onFinish={finish} />,
  };
}
