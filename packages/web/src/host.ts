import { createContext, useContext } from 'react';
import type { Context } from 'react';
import type { WireRecord } from '@azx-pbc/axiom-runtime';

/**
 * How a host's request for the device's position ended.
 *
 * A denial and an absent device are different facts, so the result is a tagged union rather than
 * `undefined`: a control that collapsed them would tell the reader nothing about why the button
 * did nothing or whether asking again could help. The adapter owns canonical decimal text; the
 * host reports the platform's numbers and the instant it read them.
 */
export type HostPositionResult =
  | {
      readonly outcome: 'granted';
      /** Decimal degrees, as the platform reports them. The adapter canonicalises the text. */
      readonly latitude: number;
      readonly longitude: number;
      /** The horizontal radius in metres, when the platform reports one. */
      readonly accuracy?: number | undefined;
      /** The instant the reading was taken, as an ISO 8601 UTC instant. */
      readonly capturedAt: string;
    }
  | { readonly outcome: 'denied' }
  | { readonly outcome: 'unavailable' }
  | { readonly outcome: 'timed-out' };

/**
 * The declared constraints a capture action must honour before it stores anything.
 *
 * The adapter checks the reference it receives, but a host that opens a picker or a camera can
 * honour the same declaration earlier: the file dialog can name the accepted types, and an
 * oversize file can be refused before it crosses the network. Passing the declaration keeps the
 * two checks one contract rather than two guesses.
 */
export interface MediaCaptureRequest {
  /** The field's translated label, so a host panel names what it is capturing for. */
  readonly label?: string | undefined;
  /** The declaration's `accept` entries, already in their canonical lower-case spelling. */
  readonly accept?: readonly string[] | undefined;
  /** The declaration's lower byte bound, when it states one. */
  readonly minBytes?: number | undefined;
  /** The declaration's upper byte bound, when it states one. */
  readonly maxBytes?: number | undefined;
  /** The repeating-row key when this field sits inside a repeating record; omitted at top level. */
  readonly rowKey?: string | number | undefined;
  /** Aborts when the capture stops mattering; check `aborted` before opening a picker. */
  readonly signal?: AbortSignal | undefined;
}

/** The context a capture action passes, so a host dialog can name the field and row it signs for. */
export interface SignatureCaptureRequest {
  readonly label?: string | undefined;
  /** The repeating-row key when this field sits inside a repeating record; omitted at top level. */
  readonly rowKey?: string | number | undefined;
  /** Aborts when the capture stops mattering; dismiss the signing dialog when it fires. */
  readonly signal?: AbortSignal | undefined;
}

/** The context a scan action passes, so a host scanner can name the field and row it reads for. */
export interface BarcodeScanRequest {
  readonly label?: string | undefined;
  /** The repeating-row key when this field sits inside a repeating record; omitted at top level. */
  readonly rowKey?: string | number | undefined;
  /** Aborts when the scan stops mattering; release the scanner when it fires. */
  readonly signal?: AbortSignal | undefined;
}

/** The context a position capture passes, so a host prompt can name the field and row it reads for. */
export interface PositionCaptureRequest {
  readonly label?: string | undefined;
  /** The repeating-row key when this field sits inside a repeating record; omitted at top level. */
  readonly rowKey?: string | number | undefined;
  /** Aborts when the capture stops mattering; stop the location request when it fires. */
  readonly signal?: AbortSignal | undefined;
}

/**
 * The capabilities a host brings to a document the device cannot perform itself.
 *
 * A `signature_capture` field is one: the signer is a service, not a browser, so a page that can
 * sign states how here and a page that cannot says nothing — the control then stays a read-only
 * value rather than a button that would fail. Every capability is keyed by the binding it acts on,
 * so a host answers for one field and the tree needs no knowledge of which document it paints.
 */
export interface HostActions {
  /**
   * Signs the record as this page currently shows it, and returns the failure when it could not.
   *
   * The values travel, because a signature binds what its signer was shown: a branch the page
   * excluded is not signed, which is what lets the projection carry the signature while omitting
   * that branch.
   */
  readonly captureSignature?:
    | ((fieldId: string, request?: SignatureCaptureRequest) => Promise<string | undefined>)
    | undefined;
  /**
   * Asks the host for one `media_ref` for a field, usually by opening its capture panel.
   *
   * The library uploads nothing and stores nothing: the host chooses the file or the live source,
   * computes the reference and its digest, and returns the closed `media_ref` record. The adapter
   * writes the answer (or appends it, for a `media_ref[]` field) and never pretends the file has
   * left the device. A host with no durable storage returns a reference it can still resolve on
   * submit. The request carries the declaration's bounds so a host can refuse before it uploads.
   */
  readonly captureMedia?:
    | ((fieldId: string, request?: MediaCaptureRequest) => Promise<WireRecord | undefined>)
    | undefined;
  /**
   * The object URL a captured `media_ref` can be previewed from.
   *
   * The library never stores bytes, so only the host can answer this. Returning `undefined` is a
   * capability answer: the control paints a neutral file glyph and the media type rather than an
   * empty image frame. The host owns the URL's lifetime and revokes it when it chooses.
   */
  readonly mediaSrc?: ((reference: WireRecord) => string | undefined) | undefined;
  /**
   * Asks the host for one code read by a scanner or a camera, for a `barcode` field.
   *
   * The library decodes nothing itself: symbology support, camera permission and the hardware
   * are the host's, and a host with none of them simply omits this port, leaving the manual
   * entry that is always on the page. A non-empty string is written through the same path the
   * keyboard uses; `undefined` and the empty string are the reader cancelling, which leaves the
   * current value alone rather than clearing a code they already typed.
   */
  readonly scanBarcode?:
    | ((fieldId: string, request?: BarcodeScanRequest) => Promise<string | undefined>)
    | undefined;
  /**
   * Asks the host for the device's current position for a `coordinate` field.
   *
   * A page that supplies this offers its reader a capture button beside the manual latitude and
   * longitude entries; a page that does not keeps the manual path alone. The adapter never reads
   * `navigator.geolocation` itself: permission, hardware and the timeout are the host's policy,
   * and a denial must be a stated outcome rather than an empty promise. No network request and no
   * map tiles are involved — a host that wants a map brings its own control through the slot map.
   */
  readonly capturePosition?:
    | ((fieldId: string, request?: PositionCaptureRequest) => Promise<HostPositionResult>)
    | undefined;
  /**
   * Paint a multi-pick list as the native `<select multiple>` instead of a checkbox group.
   *
   * The default is a checkbox group: a native multi-select needs Ctrl/Cmd-click on desktop and
   * has no usable affordance on iOS. A host that has styled and tested the native control for
   * its own platform asks for it here; the binding, value and errors are the same either way.
   */
  readonly nativeMultiSelect?: boolean | undefined;
  /**
   * Paint a `timeslot` as the native `<select>` instead of the calendar and day column. The
   * default is the scheduler, which keeps the same wire value and rules.
   */
  readonly nativeTimeslot?: boolean | undefined;
}

/** The capabilities in force; a page that supplies none keeps every control read-only. */
export const HostActionsContext: Context<HostActions> = createContext<HostActions>({});

/** The host capabilities this page supplies. */
export function useHostActions(): HostActions {
  return useContext(HostActionsContext);
}

/**
 * The locale the adapter paints, for the punctuation a text control reads.
 *
 * Messages resolve their own locale through the host's formatter; this is the narrower fact a
 * buffered number needs — which mark separates a whole from its fraction (`125,50` in `es`,
 * `125.50` in `en`) and which groups digits. `undefined` keeps the canonical pair.
 */
export const LocaleContext: Context<string | undefined> = createContext<string | undefined>(
  undefined,
);

/** The locale in force for the tree being rendered. */
export function useLocale(): string | undefined {
  return useContext(LocaleContext);
}
