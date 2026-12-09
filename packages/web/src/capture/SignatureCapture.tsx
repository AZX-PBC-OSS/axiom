/**
 * A signature pad with three keyboard-reachable ways to sign.
 *
 * A pointer-drawn canvas alone is not accessible: a keyboard or screen-reader user cannot make a
 * stroke, and a canvas exposed as an interactive control would tell them to do something they
 * cannot do. The pad therefore offers the drawn path *and* two alternatives that produce the same
 * PNG — type a name rendered into the canvas, or upload an image of a signature. The canvas is
 * hidden from assistive technology and a live status states whether anything has been drawn.
 *
 * `signature_pad` owns the pointer maths, velocity smoothing and high-DPI redrawing. Undo is the
 * library's own data model through `toData`/`fromData`, and the minimum-stroke threshold is this
 * component's: a tap is not a signature, and the reader is told so in a sentence.
 */
import SignaturePad from 'signature_pad';
import type { PointGroup } from 'signature_pad';
import type { WireRecord } from '@azx-pbc/axiom-runtime';
import { useEffect, useId, useRef, useState } from 'react';
import type { ChangeEvent, PointerEvent as ReactPointerEvent, ReactElement } from 'react';
import { useLocale } from '../host.js';
import type { PartialUndefined } from '../merge-defined.js';
import { captureMessages } from './copy.js';
import type { CaptureMessages } from './copy.js';

/** The drawing modes, one radio group. */
export type SignatureMode = 'draw' | 'type' | 'upload';

/** The props a signature panel paints from. */
export interface SignatureCaptureProps {
  /** The field's label: the group's accessible name. */
  readonly name: string;
  /** A sentence describing what is being signed; it is the group's description. */
  readonly description?: string | undefined;
  /** The canvas width in CSS pixels. */
  readonly width?: number | undefined;
  /** The canvas height in CSS pixels. */
  readonly height?: number | undefined;
  /** The shortest drawn path, in CSS pixels, that counts as a signature. */
  readonly minimumStrokePixels?: number | undefined;
  readonly required?: boolean | undefined;
  /** A host or declaration refusal to paint beside the pad. */
  readonly error?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly messages?: PartialUndefined<CaptureMessages> | undefined;
  /**
   * Writes the PNG and answers the closed `media_ref`; storage is never the panel's.
   *
   * The signal aborts the moment the reader clears the pad, switches mode, cancels, or leaves, so
   * a host can stop an upload of a signature the record will never carry.
   */
  readonly store: (image: Blob, signal: AbortSignal) => Promise<WireRecord | undefined>;
  /** Called after the host stored the image, with the reference it wrote. */
  readonly onCaptured?: ((reference: WireRecord) => void) | undefined;
  readonly onCancel?: (() => void) | undefined;
}

type ContentKind = 'empty' | 'draw' | 'type' | 'upload';

/** A refusal: a whole catalogue sentence, and the host's reason kept out of it. */
interface Refusal {
  readonly sentence: string;
  readonly detail?: string;
}

/** A PNG of the canvas, or `undefined` when the platform cannot encode one. */
function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob | undefined> {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob !== 'function') {
      resolve(undefined);
      return;
    }
    canvas.toBlob((blob) => resolve(blob ?? undefined), 'image/png');
  });
}

/** The accent colour the theme declares, with a neutral ink when no stylesheet is present. */
function accentColour(canvas: HTMLCanvasElement): string {
  const declared = getComputedStyle(canvas).getPropertyValue('--ax-accent').trim();
  return declared === '' ? '#111113' : declared;
}

/**
 * The surface the pad paints on, read from the same sheet that paints the rest of the form.
 *
 * The pad fills its own canvas, so the stylesheet's `background` on the element is not what a
 * reader sees: this value is. Reading it keeps a dark-mode pad dark (a hardcoded white rectangle
 * in a dark form also drops the accent ink to ~3:1, below AA).
 */
function surfaceColour(canvas: HTMLCanvasElement): string {
  const declared = getComputedStyle(canvas).getPropertyValue('--ax-surface').trim();
  return declared === '' ? '#ffffff' : declared;
}

/** The host's stated reason for an error-shaped value, when it carried one. */
function detailOf(error: unknown): string | undefined {
  if (error instanceof Error && error.message !== '') return error.message;
  return undefined;
}

/** One signature pad. */
export function SignatureCapture(props: SignatureCaptureProps): ReactElement {
  const {
    name,
    description,
    width = 480,
    height = 180,
    minimumStrokePixels = 12,
    required = false,
    error,
    disabled = false,
    messages: overrides,
    store,
    onCaptured,
    onCancel,
  } = props;
  const locale = useLocale();
  const messages = captureMessages(locale, overrides);
  const baseId = useId();
  const descriptionId = `${baseId}-description`;
  const modeId = `${baseId}-mode`;
  const typedId = `${baseId}-typed`;
  const uploadId = `${baseId}-upload`;
  const statusId = `${baseId}-status`;

  const padWrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const padRef = useRef<SignaturePad | null>(null);
  const inkRef = useRef<string>('#111113');
  const lastPointRef = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const distanceRef = useRef<number>(0);
  const mountedRef = useRef(true);
  const uploadUrlRef = useRef<string | undefined>(undefined);
  const sizeRef = useRef<{ readonly width: number; readonly height: number }>({ width, height });
  const pendingStrokesRef = useRef<
    { readonly data: PointGroup[]; readonly width: number; readonly height: number } | undefined
  >(undefined);
  /**
   * The signing attempt that owns the pad, advanced by every gesture that abandons one.
   *
   * Encoding and storing both answer later than they are asked. A clear, a mode switch or a
   * cancel between the press and the answer means the canvas no longer holds that signature, so
   * the attempt it belonged to may not paint a result over what the reader did next.
   */
  const attemptRef = useRef(0);
  /** A synchronous guard: a second press must not reach `store` before the first repaint. */
  const inFlightRef = useRef(false);
  /** The store request this pad may still be waiting on, so abandoning it can stop it. */
  const saveRef = useRef<AbortController | null>(null);

  const [measuredWidth, setMeasuredWidth] = useState<number | undefined>(undefined);
  const [mode, setMode] = useState<SignatureMode>('draw');
  const [typedName, setTypedName] = useState('');
  const [content, setContent] = useState<ContentKind>('empty');
  const [refusal, setRefusal] = useState<Refusal | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [captured, setCaptured] = useState<WireRecord | undefined>(undefined);

  const canvasWidth =
    measuredWidth === undefined ? width : Math.max(1, Math.min(width, measuredWidth));
  const canvasHeight = Math.max(1, Math.round((canvasWidth * height) / Math.max(1, width)));

  useEffect(() => {
    const wrap = padWrapRef.current;
    if (wrap === null) return;
    const measure = (): void => {
      const available = Math.floor(wrap.clientWidth);
      if (available <= 0) return;
      const next = Math.min(width, available);
      setMeasuredWidth((current) => (current === next ? current : next));
    };
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    return () => {
      observer.disconnect();
    };
  }, [width]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pendingStrokesRef.current = undefined;
      const controller = saveRef.current;
      saveRef.current = null;
      controller?.abort();
      if (uploadUrlRef.current !== undefined) {
        URL.revokeObjectURL(uploadUrlRef.current);
        uploadUrlRef.current = undefined;
      }
    };
  }, []);

  // A typed name is rendered into the same canvas, so it becomes the same PNG rather than a
  // second kind of value. Both painters live in refs so resizing or theme changes can repaint
  // them over the resized or re-themed surface.
  const paintTypedRef = useRef<() => void>(() => undefined);
  const paintUploadRef = useRef<() => void>(() => undefined);

  // One canvas, one pad. The backing store is scaled by the device ratio while the context is
  // scaled back to CSS pixels, so pointer coordinates stay 1:1 at every viewport width and the
  // PNG is never stretched or blurry.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const ratio = Math.max(window.devicePixelRatio || 1, 1);
    canvas.width = Math.round(canvasWidth * ratio);
    canvas.height = Math.round(canvasHeight * ratio);
    canvas.style.width = `${String(canvasWidth)}px`;
    canvas.style.height = `${String(canvasHeight)}px`;
    const context = canvas.getContext('2d');
    if (context === null) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    sizeRef.current = { width: canvasWidth, height: canvasHeight };
    inkRef.current = accentColour(canvas);
    const pad = new SignaturePad(canvas, {
      backgroundColor: surfaceColour(canvas),
      penColor: inkRef.current,
      minWidth: 0.6,
      maxWidth: 2.4,
      throttle: 8,
      minDistance: 3,
    });
    padRef.current = pad;
    const prior = pendingStrokesRef.current;
    pendingStrokesRef.current = undefined;
    if (prior !== undefined && prior.data.length > 0 && prior.width > 0 && prior.height > 0) {
      const scaleX = canvasWidth / prior.width;
      const scaleY = canvasHeight / prior.height;
      const scaled: PointGroup[] = prior.data.map((group) => ({
        ...group,
        points: group.points.map((point) => ({
          ...point,
          x: point.x * scaleX,
          y: point.y * scaleY,
        })),
      }));
      pad.fromData(scaled);
    } else {
      distanceRef.current = 0;
    }
    paintTypedRef.current();
    paintUploadRef.current();
    return () => {
      const data = pad.toData();
      if (data.length > 0) {
        pendingStrokesRef.current = { data, width: canvasWidth, height: canvasHeight };
      }
      pad.off();
      padRef.current = null;
    };
  }, [canvasWidth, canvasHeight]);

  useEffect(() => {
    if (mode !== 'type') {
      paintTypedRef.current = () => undefined;
      return;
    }
    const pad = padRef.current;
    const canvas = canvasRef.current;
    if (pad === null || canvas === null) return;
    const paint = (): void => {
      pad.clear();
      const trimmed = typedName.trim();
      if (trimmed === '') {
        distanceRef.current = 0;
        return;
      }
      const context = canvas.getContext('2d');
      if (context === null) return;
      const { width: activeWidth, height: activeHeight } = sizeRef.current;
      const size = Math.max(20, Math.min(activeHeight * 0.36, 64));
      context.fillStyle = inkRef.current;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.font = `italic ${String(Math.round(size))}px "Segoe Script", "Bradley Hand", cursive`;
      context.fillText(trimmed, activeWidth / 2, activeHeight / 2, Math.max(1, activeWidth - 32));
      distanceRef.current = minimumStrokePixels;
    };
    paintTypedRef.current = paint;
    paint();
  }, [mode, typedName, minimumStrokePixels]);

  // A theme can change under a mounted pad: the scheme attribute, a host's inline token, or the
  // system preference an `auto` subtree follows. The pad paints into its own canvas, so nothing
  // repaints it for free — this effect re-fills it with the new surface, keeps the strokes it
  // already holds, and repoints the pen at the new accent.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const repaint = (): void => {
      const pad = padRef.current;
      if (pad === null) return;
      const surface = surfaceColour(canvas);
      const ink = accentColour(canvas);
      if (surface === pad.backgroundColor && ink === inkRef.current) return;
      inkRef.current = ink;
      const strokes: PointGroup[] = pad.toData();
      pad.backgroundColor = surface;
      pad.penColor = ink;
      pad.clear();
      if (strokes.length > 0) pad.fromData(strokes);
      // Typed names and uploaded images are not stroke data, so both are painted again over the
      // new fill; clearing either one would leave the status claiming content the canvas lost.
      paintTypedRef.current();
      paintUploadRef.current();
    };
    const observer = new MutationObserver(repaint);
    // A scheme can be declared anywhere above the pad and a host may restate a token inline on any
    // of those elements, so the whole ancestor chain is observed — not just the document root.
    for (let node = canvas.parentElement; node !== null; node = node.parentElement) {
      observer.observe(node, {
        attributes: true,
        attributeFilter: ['style', 'class', 'data-ax-scheme', 'data-ax-density'],
      });
    }
    const media =
      typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : undefined;
    media?.addEventListener('change', repaint);
    return () => {
      observer.disconnect();
      media?.removeEventListener('change', repaint);
    };
  }, []);

  // Typed content is derived from the field rather than stored again: the effect above only
  // paints it, and a keystroke is the state that changed.
  const effectiveContent: ContentKind =
    mode === 'type' ? (typedName.trim() === '' ? 'empty' : 'type') : content;

  const abandonAttempt = (): void => {
    attemptRef.current += 1;
    inFlightRef.current = false;
    const controller = saveRef.current;
    saveRef.current = null;
    controller?.abort();
    setSaving(false);
  };

  /** Whether an answer from `attempt` still owns this pad. */
  const ownsAttempt = (attempt: number): boolean =>
    mountedRef.current && attempt === attemptRef.current;

  const clearAll = (): void => {
    abandonAttempt();
    if (uploadUrlRef.current !== undefined) {
      URL.revokeObjectURL(uploadUrlRef.current);
      uploadUrlRef.current = undefined;
    }
    pendingStrokesRef.current = undefined;
    padRef.current?.clear();
    paintUploadRef.current = () => undefined;
    distanceRef.current = 0;
    lastPointRef.current = null;
    setTypedName('');
    setContent('empty');
    setRefusal(undefined);
    // A cleared pad is ready for another signature, even after the host stored the last one.
    setCaptured(undefined);
  };

  const chooseMode = (next: SignatureMode): void => {
    if (next === mode) return;
    clearAll();
    setMode(next);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (mode !== 'draw' || disabled) return;
    // New ink is a new signing intent. Do not let the previous canvas finish storing over it.
    if (inFlightRef.current) abandonAttempt();
    lastPointRef.current = { x: event.clientX, y: event.clientY };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // A synthetic pointer in a review story has no active pointer to capture; the stroke
      // still draws because the move listener is on the window.
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (mode !== 'draw') return;
    const last = lastPointRef.current;
    if (last === null) return;
    distanceRef.current += Math.hypot(event.clientX - last.x, event.clientY - last.y);
    lastPointRef.current = { x: event.clientX, y: event.clientY };
  };

  const onPointerEnd = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (mode !== 'draw') return;
    lastPointRef.current = null;
    if (
      typeof event.currentTarget.hasPointerCapture === 'function' &&
      event.currentTarget.hasPointerCapture(event.pointerId)
    ) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const pad = padRef.current;
    if (pad !== null && !pad.isEmpty()) setContent('draw');
  };

  const undo = (): void => {
    const pad = padRef.current;
    if (pad === null) return;
    if (mode === 'draw') {
      const data: PointGroup[] = pad.toData();
      data.pop();
      pad.clear();
      if (data.length > 0) pad.fromData(data);
      // The threshold is a path length, which the pad's data does not keep; a surviving stroke
      // is enough to allow the signature, and an empty pad falls back to the typed guidance.
      distanceRef.current = data.length > 0 ? minimumStrokePixels : 0;
      setContent(data.length > 0 ? 'draw' : 'empty');
      return;
    }
    clearAll();
  };

  const chooseImage = (event: ChangeEvent<HTMLInputElement>): void => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (file === undefined) return;
    if (!file.type.startsWith('image/')) {
      setRefusal({ sentence: messages.signatureNotAnImage(file.name) });
      return;
    }
    const pad = padRef.current;
    const canvas = canvasRef.current;
    if (pad === null || canvas === null) {
      setRefusal({ sentence: messages.signatureCanvasUnavailable });
      return;
    }
    const context = canvas.getContext('2d');
    if (context === null) {
      setRefusal({ sentence: messages.signatureCanvasUnavailable });
      return;
    }
    if (uploadUrlRef.current !== undefined) {
      URL.revokeObjectURL(uploadUrlRef.current);
      uploadUrlRef.current = undefined;
    }
    if (inFlightRef.current) abandonAttempt();
    const url = URL.createObjectURL(file);
    uploadUrlRef.current = url;
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      if (!mountedRef.current || uploadUrlRef.current !== url) return;
      uploadUrlRef.current = undefined;
      pad.clear();
      const paint = (): void => {
        const activeContext = canvasRef.current?.getContext('2d') ?? context;
        const { width: activeWidth, height: activeHeight } = sizeRef.current;
        const inset = 12;
        const scale = Math.min(
          Math.max(1, activeWidth - inset * 2) / Math.max(1, image.naturalWidth),
          Math.max(1, activeHeight - inset * 2) / Math.max(1, image.naturalHeight),
        );
        const drawWidth = Math.max(1, image.naturalWidth * scale);
        const drawHeight = Math.max(1, image.naturalHeight * scale);
        activeContext.drawImage(
          image,
          (activeWidth - drawWidth) / 2,
          (activeHeight - drawHeight) / 2,
          drawWidth,
          drawHeight,
        );
      };
      // The object URL is revoked after decoding, but the loaded image remains paintable. Keep
      // its painter for a theme refill, just as typed text keeps its own painter above.
      paintUploadRef.current = paint;
      paint();
      distanceRef.current = minimumStrokePixels;
      setContent('upload');
      setRefusal(undefined);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      if (!mountedRef.current || uploadUrlRef.current !== url) return;
      uploadUrlRef.current = undefined;
      setRefusal({ sentence: messages.signatureUploadRefused() });
    };
    image.src = url;
  };

  const confirm = async (): Promise<void> => {
    setRefusal(undefined);
    if (inFlightRef.current || captured !== undefined) return;
    if (mode === 'draw') {
      const pad = padRef.current;
      if (pad === null || pad.isEmpty() || distanceRef.current < minimumStrokePixels) {
        setRefusal({ sentence: messages.signatureStrokeTooShort });
        return;
      }
    } else if (mode === 'type') {
      if (typedName.trim() === '') {
        setRefusal({ sentence: messages.signatureTypedRequired });
        return;
      }
    } else if (effectiveContent !== 'upload') {
      setRefusal({ sentence: messages.signatureImageRequired });
      return;
    }
    const canvas = canvasRef.current;
    if (canvas === null) {
      setRefusal({ sentence: messages.signatureCanvasUnavailable });
      return;
    }
    const attempt = attemptRef.current;
    inFlightRef.current = true;
    setSaving(true);
    const controller = new AbortController();
    saveRef.current = controller;
    try {
      const blob = await canvasBlob(canvas);
      if (!ownsAttempt(attempt)) return;
      if (blob === undefined) {
        setRefusal({ sentence: messages.signatureCanvasUnavailable });
        return;
      }
      const reference = await store(blob, controller.signal);
      if (!ownsAttempt(attempt)) return;
      if (reference === undefined) {
        setRefusal({ sentence: messages.signatureStoreFailed() });
        return;
      }
      setCaptured(reference);
      onCaptured?.(reference);
    } catch (caught) {
      if (!ownsAttempt(attempt)) return;
      const detail = detailOf(caught);
      setRefusal({
        sentence: messages.signatureStoreFailed(),
        ...(detail === undefined ? {} : { detail }),
      });
    } finally {
      if (ownsAttempt(attempt)) {
        inFlightRef.current = false;
        saveRef.current = null;
        setSaving(false);
      }
    }
  };

  const status =
    captured !== undefined
      ? messages.signatureStored
      : effectiveContent === 'empty'
        ? messages.signatureEmpty
        : messages.signatureDrawn;

  return (
    <fieldset
      className="ax-signature"
      disabled={disabled}
      aria-describedby={`${descriptionId} ${statusId}`}
      data-signature-mode={mode}
    >
      <legend className="ax-signature__legend">
        {name}
        {required ? (
          <>
            {' '}
            <span className="ax-capture__required">{messages.requiredMarker}</span>
          </>
        ) : null}
      </legend>
      <p className="ax-hint" id={descriptionId}>
        {description ?? messages.signatureDrawHelp}
      </p>
      {error === undefined ? null : (
        <p className="ax-error" role="alert">
          {error}
        </p>
      )}
      {required ? <p className="ax-hint">{messages.signatureRequired}</p> : null}

      <fieldset className="ax-signature__modes">
        <legend className="ax-label">{messages.signatureModeLegend}</legend>
        <label className="ax-choice" htmlFor={`${modeId}-draw`}>
          <input
            id={`${modeId}-draw`}
            type="radio"
            name={modeId}
            value="draw"
            checked={mode === 'draw'}
            onChange={() => chooseMode('draw')}
          />
          <span>{messages.signatureModeDraw}</span>
        </label>
        <label className="ax-choice" htmlFor={`${modeId}-type`}>
          <input
            id={`${modeId}-type`}
            type="radio"
            name={modeId}
            value="type"
            checked={mode === 'type'}
            onChange={() => chooseMode('type')}
          />
          <span>{messages.signatureModeType}</span>
        </label>
        <label className="ax-choice" htmlFor={`${modeId}-upload`}>
          <input
            id={`${modeId}-upload`}
            type="radio"
            name={modeId}
            value="upload"
            checked={mode === 'upload'}
            onChange={() => chooseMode('upload')}
          />
          <span>{messages.signatureModeUpload}</span>
        </label>
      </fieldset>

      <div ref={padWrapRef} className="ax-signature__pad-wrap">
        <canvas
          ref={canvasRef}
          className="ax-signature__pad"
          aria-hidden="true"
          data-signature-canvas=""
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          style={{
            inlineSize: `${String(canvasWidth)}px`,
            blockSize: `${String(canvasHeight)}px`,
            pointerEvents: mode === 'draw' ? 'auto' : 'none',
            touchAction: 'none',
          }}
        />
      </div>

      {mode === 'type' ? (
        <div className="ax-signature__field">
          <label className="ax-label" htmlFor={typedId}>
            {messages.signatureTypedLabel}
          </label>
          <input
            id={typedId}
            className="ax-control ax-signature__typed"
            type="text"
            autoComplete="name"
            value={typedName}
            placeholder={messages.signatureTypedPlaceholder}
            onChange={(event) => {
              // The encoder has already taken the old name. Editing it abandons that PNG rather
              // than committing a signature the reader has just replaced.
              if (inFlightRef.current) abandonAttempt();
              setTypedName(event.target.value);
            }}
          />
        </div>
      ) : null}

      {mode === 'upload' ? (
        <div className="ax-signature__field">
          <label className="ax-label" htmlFor={uploadId}>
            {messages.signatureUploadLabel}
          </label>
          <input
            id={uploadId}
            className="ax-control ax-signature__upload"
            type="file"
            accept="image/*"
            onChange={chooseImage}
          />
        </div>
      ) : null}

      <p className="ax-hint" role="status" id={statusId}>
        {status}
      </p>
      {refusal === undefined ? null : (
        <div className="ax-error" role="alert">
          <p>{refusal.sentence}</p>
          {refusal.detail === undefined ? null : <p className="ax-hint">{refusal.detail}</p>}
        </div>
      )}

      <div className="ax-actions ax-signature__actions">
        <button
          type="button"
          className="ax-button ax-button--secondary"
          onClick={undo}
          disabled={effectiveContent === 'empty' || saving}
        >
          {messages.signatureUndo}
        </button>
        <button
          type="button"
          className="ax-button ax-button--secondary"
          onClick={clearAll}
          disabled={effectiveContent === 'empty' || saving}
        >
          {messages.signatureClear}
        </button>
        <button
          type="button"
          className="ax-button ax-button--secondary"
          onClick={() => void confirm()}
          disabled={saving || captured !== undefined}
        >
          {saving ? messages.signatureSaving : messages.signatureUse}
        </button>
        <button
          type="button"
          className="ax-button ax-button--secondary"
          onClick={() => {
            abandonAttempt();
            onCancel?.();
          }}
        >
          {messages.cancel}
        </button>
      </div>
    </fieldset>
  );
}
