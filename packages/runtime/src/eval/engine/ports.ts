import type { OptionDomains } from '../options.js';

/**
 * The host seams a stateful session is given, `[ENGINE-1.1.2]`.
 *
 * The engine reads no clock, locale, randomness or ambient state, so everything a session
 * cannot derive from the artifact crosses here. The shapes are structural — a function and an
 * object with one method — so a React Native host and a Node host satisfy the same contract
 * without importing either platform.
 */

/**
 * Mints the identity of one row of an `assigned` array, `[IDENT-2.1.2]`.
 *
 * Axiom never mints one itself: an identifier derived from a clock or a random source would
 * make the same document decide differently on two hosts. The factory is required at open
 * whenever the artifact declares an assigned array, and a session started without it refuses
 * rather than falling back to position.
 */
export type IdFactory = () => string;

/**
 * Structural cancellation signal backed by the host platform's real `AbortSignal`, ES2022 and
 * Hermes-safe with zero DOM globals.
 *
 * When a host provides `globalThis.AbortController` (browsers, Node, React Native), the runtime's
 * cancellation port attaches that controller's own `AbortSignal` so callers can forward it
 * directly to `fetch(url, { signal })` or native cancellation hooks. On a bare Hermes runtime
 * without `AbortController`, the optional `abortSignal` member is omitted (`undefined`) rather
 * than replaced by a fake wrapper object.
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
 * One cancellable request's abort state, `[DATA-5.1.2]`.
 *
 * The shape is structural on purpose: a browser host may wrap an `AbortController`, a React
 * Native host its own primitive, and the page machine never imports either. A response that
 * arrives on an aborted signal belongs to a superseded request and commits nothing.
 */
export interface CancellationSignal {
  readonly aborted: boolean;
  /**
   * The host platform's real `AbortSignal` backing this cancellation signal when
   * `globalThis.AbortController` is available; `undefined` on a bare Hermes host without one.
   */
  readonly abortSignal?: HostAbortSignal | undefined;
  /** Registers a listener for the abort; returns its release, and runs it at once if aborted. */
  onAbort(listener: () => void): () => void;
  /** Aborts this signal. The port that handed it out forgets it. */
  abort(): void;
}

/**
 * The port one caller begins a cancellable request through.
 *
 * `begin()` cancels the signal last handed out before it returns, so "is this response stale?"
 * has exactly one answer — the signal — and a caller cannot forget to cancel the previous one.
 */
export interface CancellationPort {
  begin(): CancellationSignal;
}

/**
 * Observes one rule evaluation, so a counted pass trace is a fact a caller can read rather
 * than a private counter.
 */
export interface EvaluationObserver {
  readonly onRuleEvaluated: (ruleId: string) => void;
}

/** The ports one session accepts, `[ENGINE-1.1.2]`. */
export interface EnginePorts {
  readonly idFactory?: IdFactory | undefined;
  readonly observer?: EvaluationObserver | undefined;
  /**
   * Reports a listener that threw while being notified. The commit is not rolled back — the
   * listener is the host's code — so this is where a host logs or counts the failure. Without
   * this port a failure is not swallowed: the other listeners are still delivered to and then
   * the first failure is thrown, and the writes that aborted emission had queued are abandoned
   * with it rather than adopted by a later call.
   */
  readonly onListenerError?: ((error: unknown, bindingKey: string) => void) | undefined;
  /**
   * The option domain a host has loaded for each binding, `[MODEL-3.1.8]`.
   *
   * The derived field state reads it once per pass to answer whether a selection the host's
   * loader no longer offers is still eligible. It is a derivation input rather than session
   * state: the engine keeps no page, cursor or error of its own, and a host that has loaded a
   * page opens the session with the map that includes it. A bare item list is shorthand for a
   * complete domain; an `OptionDomain` with `complete: false` states partial evidence, so
   * absence from its loaded items is not a refusal. Loaded items still answer availability and
   * diagnostics either way.
   */
  readonly optionDomains?: OptionDomains | undefined;
}
