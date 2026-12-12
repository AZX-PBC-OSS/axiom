import type { FieldRef } from '@azx-pbc/axiom-runtime';
import type { SessionEngine } from '../session-engine.js';
import { bindingKey, bindingRef } from './bindings.js';
import { bindingErrors } from './errors.js';
import type { FieldFacts } from './fields.js';

/**
 * The submission facts one session publishes.
 *
 * Replacing this record on a transition, rather than mutating it, is what lets the summary cache
 * compare one reference instead of five numbers, and what keeps a transition that states nothing
 * new from rebuilding the summary it already built.
 */
export interface SubmissionState {
  /** How many submissions this session has attempted, including the one in flight. */
  readonly submitCount: number;
  /** Whether a submission is in flight, the state `aria-busy` may announce. */
  readonly isSubmitting: boolean;
  /** Whether the last settled submission reached its handler and it returned without throwing. */
  readonly submitSucceeded: boolean;
  /** Whether the last attempt was refused and the summary is still announcing it. */
  readonly verdictStated: boolean;
  /**
   * How many refused attempts this session has stated, from zero.
   *
   * It is monotonic for the whole session: a second refusal of an unchanged record moves nothing
   * else in the summary, so the sequence is what makes it a fresh announcement for a live region.
   */
  readonly verdictSequence: number;
}

/** A session that has not attempted a submission yet. */
const NO_SUBMISSION: SubmissionState = Object.freeze({
  submitCount: 0,
  isSubmitting: false,
  submitSucceeded: false,
  verdictStated: false,
  verdictSequence: 0,
});

/**
 * The submission state machine of one session.
 *
 * The store keeps the submission itself: the summary it reads, the export it projects, the
 * handlers it calls and the publish it owes. This owns only what those steps move, so a store
 * method reads as the sequence it performs rather than as five field assignments per step.
 */
export interface SubmissionLifecycle {
  /**
   * Starts one submission, or hands the caller the attempt already in flight.
   *
   * Two `handleSubmit` calls before the first settles share one promise, one run and the options
   * of the call that started it. The attempt is released from both arms of the settlement, so a
   * rejected one does not wedge the session on a call that already ended.
   */
  runShared(run: () => Promise<void>): Promise<void>;
  /** Records a new attempt: it counts, it is in flight, and its outcome is undecided. */
  begin(): void;
  /** States that this attempt was refused, advancing the announcement sequence. */
  refuse(): void;
  /** Retires the announcement after a user edit or a submission that reached its handler. */
  clearVerdict(): void;
  /** Records that the attempt's handler returned without throwing. */
  succeed(): void;
  /** Records that the attempt settled, whether it succeeded, refused or threw. */
  finish(): void;
  /**
   * Claims one refused-verdict sequence for a live region.
   *
   * Returns `true` exactly once per monotonic sequence higher than every sequence claimed so far,
   * advancing the high-water mark without publishing. A sequence a caller invents (a negative
   * number, a fraction, a repeated value) is refused rather than replayed.
   */
  claimVerdictAnnouncement(sequence: number): boolean;
  /**
   * Starts a new session record over the same submission history.
   *
   * Only the record-scoped facts reset: the two sequences keep counting, because the next refusal
   * of the new record still has to read as a fresh announcement.
   */
  reset(): void;
  /** The submission facts the session currently states. */
  state(): SubmissionState;
}

/** Opens the submission state machine of one session. */
export function createSubmissionLifecycle(): SubmissionLifecycle {
  let state: SubmissionState = NO_SUBMISSION;
  /** High-water mark of sequences a live region already announced; survives `reset()`. */
  let claimedVerdictSequence = 0;
  let inFlight: Promise<void> | null = null;

  function runShared(run: () => Promise<void>): Promise<void> {
    if (inFlight !== null) return inFlight;
    let resolveShared = (): void => undefined;
    let rejectShared = (_reason: unknown): void => undefined;
    const shared = new Promise<void>((resolve, reject) => {
      resolveShared = resolve;
      rejectShared = reject;
    });
    // The runner can publish or invoke a host handler before it returns. Install the shared
    // promise first so a submit either of those starts re-enters this attempt rather than posting
    // a second one.
    inFlight = shared;
    const settle = (): void => {
      // A release names the attempt it belongs to, so a settlement cannot clear a promise a newer
      // attempt installed in the same slot.
      if (inFlight === shared) inFlight = null;
    };
    void shared.then(settle, settle);
    try {
      void run().then(resolveShared, rejectShared);
    } catch (error) {
      rejectShared(error);
    }
    return shared;
  }

  function begin(): void {
    state = {
      ...state,
      submitCount: state.submitCount + 1,
      isSubmitting: true,
      // The last attempt's success answers the last attempt: a new one clears it before it has
      // decided, so a control cannot show the previous success beside this attempt's failure.
      submitSucceeded: false,
    };
  }

  function refuse(): void {
    state = { ...state, verdictStated: true, verdictSequence: state.verdictSequence + 1 };
  }

  function clearVerdict(): void {
    // Every user edit reaches here, and almost none of them retire a stated verdict. Returning
    // the same record keeps the summary cache a hit on that common path.
    if (!state.verdictStated) return;
    state = { ...state, verdictStated: false };
  }

  function succeed(): void {
    state = { ...state, submitSucceeded: true };
  }

  function finish(): void {
    state = { ...state, isSubmitting: false };
  }

  function claimVerdictAnnouncement(sequence: number): boolean {
    if (!Number.isSafeInteger(sequence) || sequence <= claimedVerdictSequence) return false;
    claimedVerdictSequence = sequence;
    return true;
  }

  function reset(): void {
    state = {
      submitCount: 0,
      isSubmitting: false,
      submitSucceeded: false,
      verdictStated: false,
      verdictSequence: state.verdictSequence,
    };
  }

  function current(): SubmissionState {
    return state;
  }

  return {
    runShared,
    begin,
    refuse,
    clearVerdict,
    succeed,
    finish,
    claimVerdictAnnouncement,
    reset,
    state: current,
  };
}

/**
 * The binding keys a failed submit names: a blocking error or an unsatisfied requirement.
 *
 * It reads the engine's committed state rather than derived props, deliberately: priming the
 * published snapshot of a binding a submit is about would make it look unchanged to the publish
 * that follows, so a control the user had already visited never heard that its failure was now
 * revealed. A member of an array is addressed per row, so its container is skipped and each of
 * its rows answers for itself.
 */
export function failingBindingsOf(
  engine: SessionEngine,
  facts: ReadonlyMap<string, FieldFacts>,
): readonly FieldRef[] {
  const refs = new Map<string, FieldRef>();
  const consider = (fieldId: string, rowKey: string | number | undefined): void => {
    const state = engine.getField(fieldId, rowKey);
    if (state.visible && bindingErrors(state).invalid) {
      refs.set(bindingKey(fieldId, rowKey), bindingRef(fieldId, rowKey));
    }
  };
  for (const field of engine.getFormState().fields) {
    const itemMember = facts.get(field.fieldId)?.arrayContainerId !== undefined;
    if (!itemMember) consider(field.fieldId, undefined);
    for (const row of field.rows ?? []) consider(field.fieldId, row.rowKey);
  }
  return [...refs.values()];
}
