/**
 * The request and cancellation vocabulary every capture control shares.
 *
 * A capture is host work Axiom does not perform itself: a signer, a picker, a scanner or a
 * position fix. Each renderer binds its own host port, but the request a control hands that port
 * and the controller it hands the request are the same across Web and Native, so the contract is
 * stated once here and each renderer aliases its published names onto it.
 *
 * The signal is the runtime's structural `HostAbortSignal` rather than the DOM's `AbortSignal`,
 * because the renderer compiles against the ES2022 floor with no ambient host types. Web states
 * the platform's own `AbortSignal` as the argument, which satisfies the constraint, so the value
 * a browser host receives is still the platform's object.
 */
import type { HostAbortSignal } from '@azx-pbc/axiom-runtime';

export type { HostAbortSignal };

/**
 * What a capture action may name about the field it acts on.
 *
 * The label lets a host sheet say what it is capturing for, and the row key lets a repeating
 * record's capture name its row. The signal aborts when the answer stops mattering, which is the
 * host's cue to dismiss a sheet or release a device.
 */
export interface HostCaptureRequest<TSignal extends HostAbortSignal = HostAbortSignal> {
  readonly label?: string | undefined;
  /** The repeating-row key when this field sits inside a repeating record; omitted at top level. */
  readonly rowKey?: string | number | undefined;
  /** Aborts when the capture stops mattering; check `aborted` before opening a picker. */
  readonly signal?: TSignal | undefined;
}

/**
 * What a media capture action may name in addition to the shared request.
 *
 * Passing the declaration's bounds keeps the host's early refusal and the adapter's own check one
 * contract rather than two guesses: the picker can filter accepted types, and an oversize capture
 * can be refused before it crosses the network.
 */
export interface HostMediaCaptureRequest<TSignal extends HostAbortSignal = HostAbortSignal>
  extends HostCaptureRequest<TSignal> {
  /** The declaration's `accept` entries, already in their canonical lower-case spelling. */
  readonly accept?: readonly string[] | undefined;
  /** The declaration's lower byte bound, when it states one. */
  readonly minBytes?: number | undefined;
  /** The declaration's upper byte bound, when it states one. */
  readonly maxBytes?: number | undefined;
}

/** The cancellable controller one capture hands its host. */
export interface HostAbortController<TSignal extends HostAbortSignal = HostAbortSignal> {
  readonly signal: TSignal;
  readonly abort: () => void;
}

/**
 * The outcome of asking a runtime for a capture cancellation controller.
 *
 * A runtime without `AbortController` cannot cancel a capture, so the caller refuses before the
 * host opens a scanner, camera or permission sheet rather than launching foreground work nothing
 * can stop. The absence is a stated outcome rather than a thrown error because it is a platform
 * fact, not a fault.
 */
export type HostAbortControllerResult<TSignal extends HostAbortSignal = HostAbortSignal> =
  | { readonly outcome: 'ready'; readonly controller: HostAbortController<TSignal> }
  | { readonly outcome: 'unavailable' };
