/**
 * One wizard cursor per form session, shared by every `useWizard` caller.
 *
 * A cursor is session state, like the values a control writes: two components that ask the
 * provider for it must see one step, one history and one answer about whether the page may be
 * left. The store keeps the form's values; this keeps the navigation the form's record does not
 * carry, and it notifies `useSyncExternalStore` consumers only when the cursor or its visited
 * history actually moved.
 */

/** The cursor's own facts: the step the host asked for, and the pages it has reached. */
export interface WizardCursorState {
  readonly chosen: string | undefined;
  readonly visited: ReadonlySet<string>;
}

/** The empty history, one identity so a fresh cursor shares it. */
const EMPTY_VISITED: ReadonlySet<string> = Object.freeze(new Set<string>());

/** One more visited page, with the same set when it was already in the history. */
export function visitedWith(
  visited: ReadonlySet<string>,
  stepId: string | undefined,
): ReadonlySet<string> {
  if (stepId === undefined || visited.has(stepId)) return visited;
  return new Set([...visited, stepId]);
}

/** A session's wizard cursor: one mutable state behind a subscription, never per hook call. */
export class WizardCursor {
  private state: WizardCursorState;
  private readonly listeners = new Set<() => void>();
  private readonly onStepChange: ((nextStepId: string | undefined) => void) | undefined;

  constructor(initialStepId?: string, onStepChange?: (nextStepId: string | undefined) => void) {
    this.state = Object.freeze({
      chosen: initialStepId,
      visited: EMPTY_VISITED,
    });
    this.onStepChange = onStepChange;
  }

  /** The published state; the same object until a move changes the cursor or its history. */
  readonly getSnapshot = (): WizardCursorState => this.state;

  /** Subscribes one consumer to cursor changes, which are the only updates this store has. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /**
   * Seeds the session's starting step once, before any caller or move has placed the cursor.
   *
   * Because one cursor serves every `useWizard` caller in the provider, only the first seed
   * takes effect: once the cursor has a chosen step, later seeds are ignored so callers cannot
   * split one session onto two steps.
   */
  seed(stepId: string): void {
    if (this.state.chosen !== undefined) return;
    this.state = Object.freeze({ chosen: stepId, visited: this.state.visited });
    for (const listener of this.listeners) listener();
  }

  /**
   * Applies one pure move.
   *
   * The updater runs against the current state, so two calls in one event advance from the
   * first call's answer rather than both reading the render they started in. It returns the
   * state it was given when nothing moved, and no listener is woken then.
   */
  update(updater: (state: WizardCursorState) => WizardCursorState): void {
    const next = updater(this.state);
    if (next === this.state) return;
    this.state = next;
    this.onStepChange?.(next.chosen);
    for (const listener of this.listeners) listener();
  }
}
