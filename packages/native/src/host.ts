import { createContext, useContext } from 'react';
import type { Context } from 'react';
import type { WireRecord } from '@azx-pbc/axiom-runtime';

/**
 * How a host's request for the device's position ended.
 *
 * A denial and an absent device are different facts, so the result is a tagged union rather than
 * `undefined`: a control that collapsed them would tell the reader nothing about why the action
 * did nothing or whether asking again could help. The adapter owns canonical decimal text for the
 * coordinates, and the coordinate wire record it writes carries no reading time, so a host that
 * needs the instant stored keeps it in a field of its own.
 */
export type HostPositionResult =
  | {
      readonly outcome: 'granted';
      /** Decimal degrees, as the platform reports them. The adapter canonicalises the text. */
      readonly latitude: number;
      readonly longitude: number;
      /** The horizontal radius in metres, when the platform reports one. */
      readonly accuracy?: number | undefined;
      /**
       * The instant the reading was taken, when the platform reports one.
       *
       * The coordinate wire record holds latitude, longitude and an optional accuracy, with no
       * member for a timestamp, so the adapter does not store it: accepted for a host that
       * passes the platform's reading straight through, and dropped on the way to the record.
       */
      readonly capturedAt?: string | undefined;
    }
  | { readonly outcome: 'denied' }
  | { readonly outcome: 'unavailable' }
  | { readonly outcome: 'timed-out' };

/**
 * The cancellation signal a capture request carries.
 *
 * The shape is structural on purpose: the renderer compiles against the ES2022 floor with no
 * ambient host types, so a bare `AbortSignal` would leave an unresolved name in the shipped
 * declarations. The value is the platform's own controller signal, so it carries the same
 * `aborted` state and notifies the same listeners as any other `AbortSignal`; a host whose own
 * code names the platform's wider type states that at its own boundary.
 *
 * A host that opens foreground UI registers an `'abort'` listener, dismisses the sheet or releases
 * the hardware when it fires, and removes the listener on every exit. A host that ignores the
 * member keeps the earlier behaviour: Axiom still drops a late answer.
 */
export interface HostAbortSignal {
  readonly aborted: boolean;
  /** The reason the platform records for the abort, when it reports one. */
  readonly reason?: unknown;
  addEventListener(
    type: 'abort',
    listener: () => void,
    options?: boolean | { readonly once?: boolean },
  ): void;
  removeEventListener(type: 'abort', listener: () => void, options?: boolean): void;
}

/**
 * The declared constraints a media capture action must honour before it stores anything.
 *
 * The adapter checks the reference it receives, and a host that opens a picker or camera can
 * honour the same declaration earlier: the picker can filter accepted types, and an oversize
 * capture can be refused before it crosses the network.
 */
export interface MediaCaptureRequest {
  /** The field's translated label, so a host sheet names what it is capturing for. */
  readonly label?: string | undefined;
  /** The enclosing repeating row's key, when the field is bound inside a repeating record. */
  readonly rowKey?: string | number | undefined;
  /** The declaration's `accept` entries, already in their canonical lower-case spelling. */
  readonly accept?: readonly string[] | undefined;
  /** The declaration's lower byte bound, when it states one. */
  readonly minBytes?: number | undefined;
  /** The declaration's upper byte bound, when it states one. */
  readonly maxBytes?: number | undefined;
  /** Aborts when the capture stops mattering; check `aborted` before opening a picker. */
  readonly signal?: HostAbortSignal | undefined;
}

/** The label and optional row key a signature capture action carries, so a host sheet can name the field. */
export interface SignatureCaptureRequest {
  readonly label?: string | undefined;
  /** The enclosing repeating row's key, when the field is bound inside a repeating record. */
  readonly rowKey?: string | number | undefined;
  /** Aborts when the capture stops mattering; dismiss the signing sheet when it fires. */
  readonly signal?: HostAbortSignal | undefined;
}

/** The label and optional row key a scan action carries, so a host scanner can name the code it is reading. */
export interface BarcodeScanRequest {
  readonly label?: string | undefined;
  /** The enclosing repeating row's key, when the field is bound inside a repeating record. */
  readonly rowKey?: string | number | undefined;
  /** Aborts when the scan stops mattering; release the scanner when it fires. */
  readonly signal?: HostAbortSignal | undefined;
}

/** The label and optional row key a position capture action carries, so a host sheet can name the field. */
export interface PositionCaptureRequest {
  readonly label?: string | undefined;
  /** The enclosing repeating row's key, when the field is bound inside a repeating record. */
  readonly rowKey?: string | number | undefined;
  /** Aborts when the capture stops mattering; stop the location request when it fires. */
  readonly signal?: HostAbortSignal | undefined;
}

/**
 * The capabilities a host brings to a document the device renderer cannot perform itself.
 *
 * A `signature_capture`, `media_capture`, or `map` field depends on host services, permissions,
 * and storage. A host that supplies a capability declares it here; a host that does not leaves the
 * port omitted, and the control stays read-only rather than offering a button that could only fail.
 * Every capability is keyed by the binding it acts on, so the tree needs no knowledge of which
 * document it paints.
 */
export interface HostActions {
  /**
   * Signs the record as this page currently shows it, and returns the failure detail when it could
   * not.
   *
   * The values travel through the host's session because a signature binds what its signer was
   * shown: a branch the screen excluded is not signed.
   */
  readonly captureSignature?:
    | ((fieldId: string, request?: SignatureCaptureRequest) => Promise<string | undefined>)
    | undefined;
  /**
   * Asks the host for one `media_ref` for a field, usually by opening a camera or file picker.
   *
   * The renderer uploads nothing and stores nothing: the host chooses the asset, computes the
   * reference and digest, and returns the closed `media_ref` record. The adapter writes the answer
   * (or appends it for a `media_ref[]` field).
   */
  readonly captureMedia?:
    | ((fieldId: string, request?: MediaCaptureRequest) => Promise<WireRecord | undefined>)
    | undefined;
  /**
   * The preview URI a captured `media_ref` can be displayed from, when the host keeps one.
   *
   * An image reference whose handler answers a URI is painted as a thumbnail labelled with the
   * file's own name; a reference of any other type, or a handler that answers `undefined`, keeps
   * the text-only row the renderer always draws.
   */
  readonly mediaSrc?: ((reference: WireRecord) => string | undefined) | undefined;
  /**
   * Asks the host for one code read by a scanner or the camera, for a `barcode` field.
   *
   * The device decodes nothing itself: symbology support, camera permission and the hardware are
   * the host's, and a host with none of them omits this port, leaving the manual entry that is
   * always on the screen. A non-empty string is written through the same path the keyboard uses;
   * `undefined` and the empty string are the reader cancelling, which leaves the current value
   * alone rather than clearing a code they already typed.
   */
  readonly scanBarcode?:
    | ((fieldId: string, request?: BarcodeScanRequest) => Promise<string | undefined>)
    | undefined;
  /**
   * Asks the host for the device's current position for a `coordinate` (`map`) field.
   *
   * Permission, hardware, and timeouts are the host's policy, and a denial is a stated outcome
   * rather than an empty promise.
   */
  readonly capturePosition?:
    | ((fieldId: string, request?: PositionCaptureRequest) => Promise<HostPositionResult>)
    | undefined;
}

/** The capabilities in force; a device that supplies none keeps capture controls read-only. */
export const HostActionsContext: Context<HostActions> = createContext<HostActions>({});

/** The host capabilities this screen supplies. */
export function useHostActions(): HostActions {
  return useContext(HostActionsContext);
}
