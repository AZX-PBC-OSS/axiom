/** Lifecycle phase of one active cross-step reveal request. */
export type RevealPhase = 'pending' | 'handled';

/** One monotonic reveal request targeting a control on a specific wizard step. */
export interface RevealEntry {
  readonly sequence: number;
  readonly stepId: string;
  readonly targetId: string;
  readonly phase: RevealPhase;
}

/**
 * Session-scoped coordinator for cross-step control reveal/focus handoff.
 *
 * Owned by `FormSession` beside `WizardCursor` so `Wizard` stays free of DOM or platform focus
 * methods. Stores at most one active entry with a monotonic sequence number. Automatically cleared
 * when `WizardCursor.update(...)` moves to a mismatched step or when the provider unmounts.
 */
export interface RevealCoordinator {
  /**
   * Records a new reveal request for `(stepId, targetId)`, superseding any prior entry, and
   * returns its monotonic sequence number.
   */
  request(stepId: string, targetId: string): number;
  /**
   * Reads the active entry when it targets `stepId`, or `undefined` when none is active or the
   * active entry targets another step. Does not mutate phase or clear the entry.
   */
  peek(stepId: string): RevealEntry | undefined;
  /**
   * Transitions a matching entry for `stepId` from `'pending'` to `'handled'` and returns it, or
   * `undefined` when no active entry targets `stepId`.
   */
  markHandled(stepId: string): RevealEntry | undefined;
  /**
   * Claims and clears the active entry when it targets `stepId`, returning it once or `undefined`
   * when none matches.
   */
  claim(stepId: string): RevealEntry | undefined;
  /**
   * Clears the active entry only when its sequence matches `sequence`, so a stale cleanup cannot
   * cancel a newer reveal request.
   */
  clear(sequence: number): void;
}

/** Internal session controller pairing the public coordinator with lifecycle hooks. */
export interface RevealCoordinatorController {
  readonly coordinator: RevealCoordinator;
  /** Clears the active entry when `nextStepId` does not match its target step. */
  clearIfStepMismatch(nextStepId: string | undefined): void;
  /** Clears any active entry on provider teardown. */
  reset(): void;
}

/** Creates one session-scoped reveal coordinator and its internal lifecycle controller. */
export function createRevealCoordinator(): RevealCoordinatorController {
  let sequence = 0;
  let active: RevealEntry | undefined;

  const coordinator: RevealCoordinator = Object.freeze({
    request(stepId: string, targetId: string): number {
      sequence += 1;
      active = Object.freeze({
        sequence,
        stepId,
        targetId,
        phase: 'pending' as const,
      });
      return sequence;
    },
    peek(stepId: string): RevealEntry | undefined {
      return active !== undefined && active.stepId === stepId ? active : undefined;
    },
    markHandled(stepId: string): RevealEntry | undefined {
      if (active === undefined || active.stepId !== stepId) return undefined;
      if (active.phase === 'handled') return active;
      active = Object.freeze({ ...active, phase: 'handled' as const });
      return active;
    },
    claim(stepId: string): RevealEntry | undefined {
      if (active === undefined || active.stepId !== stepId) return undefined;
      const entry = active;
      active = undefined;
      return entry;
    },
    clear(targetSequence: number): void {
      if (active !== undefined && active.sequence === targetSequence) {
        active = undefined;
      }
    },
  });

  return {
    coordinator,
    clearIfStepMismatch(nextStepId: string | undefined): void {
      if (active !== undefined && active.stepId !== nextStepId) {
        active = undefined;
      }
    },
    reset(): void {
      active = undefined;
    },
  };
}
