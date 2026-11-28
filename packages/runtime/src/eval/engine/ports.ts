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
 * One cancellable request's abort state, `[DATA-5.1.2]`.
 *
 * The shape is structural on purpose: a browser host may wrap an `AbortController`, a React
 * Native host its own primitive, and the page machine never imports either. A response that
 * arrives on an aborted signal belongs to a superseded request and commits nothing.
 */
export interface CancellationSignal {
  readonly aborted: boolean;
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
  readonly idFactory?: IdFactory;
  readonly observer?: EvaluationObserver;
  /**
   * Reports a listener that threw while being notified. The commit is not rolled back — the
   * listener is the host's code — so this is where a host logs or counts the failure. Without
   * this port a failure is not swallowed: the other listeners are still delivered to and then
   * the first failure is thrown, and the writes that aborted emission had queued are abandoned
   * with it rather than adopted by a later call.
   */
  readonly onListenerError?: (error: unknown, bindingKey: string) => void;
  /**
   * The option domain a host has loaded for each binding, `[MODEL-3.1.8]`.
   *
   * The derived field state reads it once per pass to answer whether a selection the host's
   * loader no longer offers is still eligible. It is a derivation input rather than session
   * state: the engine keeps no page, cursor or error of its own, and a host that has loaded a
   * page opens the session with the map that includes it.
   */
  readonly optionDomains?: OptionDomains;
}
