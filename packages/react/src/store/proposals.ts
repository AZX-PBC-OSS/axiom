import { assertNever } from '@azx-pbc/axiom-runtime';
import type { EngineOperation, FieldRef, FormBlocker } from '@azx-pbc/axiom-runtime';
import type { SessionCandidate, SessionCandidateDelta } from '../session-engine.js';

/**
 * A change set the session derived but did not apply, `[ENGINE-8.2.1]`.
 *
 * The candidate is the state `Engine.propose` derived, so applying the proposal installs exactly
 * what a host showed: an assigned row's key is minted once, the report is the candidate's, and
 * the apply costs one publish. The delta is what applying would move, stated as data, so a host
 * can confirm a change set before anything is committed. It is built on first read, because the
 * two report digests it carries require sealing both reports; `addedBlockers` is the cheap
 * answer a host reads to decide whether the change set is worth showing at all. A preview
 * session derives the same shape with both digests withheld: the delta's type states them as
 * `never` there, so a host narrows the arm once and never reads a digest a draft does not have.
 *
 * The delta closure retains the committed base state it is diffed against until the first read
 * of `delta`, because the digests must name the report that base decided; after that read the
 * memoised delta is all the getter keeps. While a proposal is pending the store holds the same
 * committed state, so declining or applying the proposal releases nothing the session was not
 * already keeping.
 */
export interface Proposal {
  readonly outcome: 'proposed';
  readonly operations: readonly EngineOperation[];
  readonly candidate: SessionCandidate;
  readonly addedBlockers: readonly FormBlocker[];
  readonly delta: SessionCandidateDelta;
}

/**
 * A user write the session staged instead of committing, which a host confirms or declines.
 *
 * A session holds one pending proposal: staging a newer one replaces the older, and the older is
 * no longer committable. `sequence` is the monotonic number that states which write is latest,
 * because two proposals derived from one basis are otherwise indistinguishable to a commit.
 */
export interface WriteProposal extends Proposal {
  /** The session's monotonic order: a larger sequence is the newer staged write. */
  readonly sequence: number;
  /**
   * The binding the write named, so a host can say which control it came from.
   *
   * A control writes one binding; a change set that names several reports the first user write,
   * read from the user-origin field operations alone. A session-input operation (`context`,
   * `env`, `access`) names no binding and never becomes the reported one.
   */
  readonly binding: FieldRef;
}

/**
 * The value-free projection of the pending proposal a form summary states.
 *
 * The summary says that a confirmation waits and which binding it edits; it carries no operation,
 * candidate or report, so a typed value cannot be reached through it and a report cannot go stale
 * behind it. The proposal to apply or discard is the one `onWriteProposed` delivered, or the one
 * `form.propose` returned.
 */
export interface PendingProposalSummary {
  /** The session's monotonic order of the staged write that waits. */
  readonly sequence: number;
  /** The binding the staged write named, so a host can say which control it came from. */
  readonly binding: FieldRef;
}

/** The codes the store refuses a proposal with before it reaches the engine. */
export type ProposalRefusalCode = 'PROPOSAL_SUPERSEDED';

/**
 * A proposal the store refused, stated in the same shape as a session refusal.
 *
 * The engine never sees this proposal: a session holds one pending proposal, and the caller
 * handed in one a newer staged write already replaced, or one whose confirmation the host
 * declined. The code is the store's own, so `STALE_BASIS` keeps meaning exactly what the engine
 * says it means.
 */
export interface ProposalRefusal {
  readonly outcome: 'refused';
  readonly code: ProposalRefusalCode;
  /** The sequence the caller's proposal carried, when it carried one. */
  readonly sequence?: number;
  /** The sequence of the proposal the store holds as pending, when it holds one. */
  readonly latest?: number;
}

/**
 * Whether a blocker offers a user an alternative that would clear it.
 *
 * Only the two arms authored with `suggests` can: a rule's alternatives and an unavailable
 * option's. The remaining arms are decided facts with a sentence, never a change set, so a
 * change set that adds one of them is reported in the delta and commits as any write does.
 */
export function offersAlternatives(blocker: FormBlocker): boolean {
  switch (blocker.kind) {
    case 'rule':
    case 'unavailableOption':
      return (blocker.suggestions?.length ?? 0) > 0;
    case 'required':
    case 'gate':
    case 'cardinality':
    case 'scale':
    case 'media':
    case 'rowCount':
    case 'invalidOption':
    case 'screen':
      return false;
    default:
      return assertNever(blocker);
  }
}

/**
 * The binding one user write edits, or `undefined` when no operation is a user's field write.
 *
 * A staged write is a control's edit, so it reports the first user-origin field binding. A
 * session-input operation (`context`, `env`, `access`) carries no binding and is skipped rather
 * than disqualifying the batch: a change set that drives the session beside a control's write is
 * still a write the user confirms, and its session input reaches the record only when the
 * proposal is applied.
 */
export function editedBinding(operations: readonly EngineOperation[]): FieldRef | undefined {
  let binding: FieldRef | undefined;
  for (const operation of operations) {
    switch (operation.kind) {
      case 'context':
      case 'env':
      case 'access':
        continue;
      case 'value':
      case 'null':
      case 'remove':
        if (operation.origin === 'user') binding ??= operation.ref;
        continue;
      case 'append':
      case 'insert':
      case 'removeRow':
      case 'move':
        if (operation.origin === 'user') binding ??= Object.freeze({ fieldId: operation.fieldId });
        continue;
      default:
        return assertNever(operation);
    }
  }
  return binding;
}

/**
 * The bindings one operation writes as the user, which the session owns from then on.
 *
 * A structural operation is a row's arrival or departure rather than a value the session wrote,
 * and a context, environment or access change owns no binding at all, so neither records one.
 * This is the one answer to "which binding did this operation write, as a user": the store
 * records provenance for it, and the rename fold needs the same list in the same order to say
 * where each written binding ended up.
 */
export function userWriteRefs(operation: EngineOperation): readonly FieldRef[] {
  switch (operation.kind) {
    case 'value':
    case 'null':
    case 'remove':
      return operation.origin === 'user' ? [operation.ref] : [];
    case 'context':
    case 'env':
    case 'access':
    case 'append':
    case 'insert':
    case 'removeRow':
    case 'move':
      return [];
    default:
      return assertNever(operation);
  }
}

/**
 * Whether one operation is the user moving the record rather than the session being fed.
 *
 * A user value write and an array shape change both make a statement about the record stale: the
 * first moved a value the user is answerable for, the second moved the rows themselves. A
 * session-input change (`context`, `env`, `access`) leaves the record exactly as it was, and a
 * system-origin value write is the runtime's own (a computed value, a captured signature), so
 * neither is the user acting.
 */
export function isUserEdit(operation: EngineOperation): boolean {
  switch (operation.kind) {
    case 'value':
    case 'null':
    case 'remove':
      return operation.origin === 'user';
    case 'append':
    case 'insert':
    case 'removeRow':
    case 'move':
      return true;
    case 'context':
    case 'env':
    case 'access':
      return false;
    default:
      return assertNever(operation);
  }
}

/**
 * Whether one operation moves rows or replaces a whole array, so a refusal about a row it
 * touched is stale.
 *
 * The kind test is exhaustive over the operation union: a new kind fails typecheck instead of
 * silently reading as a value write. The container replacement is a value write to the array
 * itself, which `isArrayContainer` answers from the declaration.
 */
export function isStructuralOperation(
  operation: EngineOperation,
  isArrayContainer: (fieldId: string) => boolean,
): boolean {
  switch (operation.kind) {
    case 'append':
    case 'insert':
    case 'removeRow':
    case 'move':
      return true;
    case 'value':
    case 'null':
    case 'remove':
      return operation.ref.rowKey === undefined && isArrayContainer(operation.ref.fieldId);
    case 'context':
    case 'env':
    case 'access':
      return false;
    default:
      return assertNever(operation);
  }
}
