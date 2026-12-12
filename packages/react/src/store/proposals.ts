import { assertNever } from '@azx-pbc/axiom-runtime';
import type { EngineOperation, FieldRef, FormBlocker } from '@azx-pbc/axiom-runtime';
import type { SessionCandidate, SessionCandidateDelta } from '../session-engine.js';
import { bindingKey } from './bindings.js';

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

/**
 * The monotonic sequence one staged proposal carries, or `undefined` for a proposal the
 * `propose` door derived outside the staging machine.
 *
 * The member is read through a guard rather than a cast: `Proposal` deliberately does not state
 * it, because a proposal that was never staged has no order to compare. A host that reconstructs
 * the wrapper states it again as data, so the guard, not the type, is what decides whether a
 * staged order is claimed at all.
 */
export function sequenceOf(proposal: Proposal): number | undefined {
  if (!('sequence' in proposal)) return undefined;
  const sequence: unknown = proposal['sequence'];
  return typeof sequence === 'number' ? sequence : undefined;
}

/**
 * Whether one operation mutates the record rather than feeding its session inputs.
 *
 * The kind test is exhaustive over the operation union, so a new operation kind fails typecheck
 * instead of silently reading as a session-input change that leaves the record clean.
 */
export function isRecordOperation(operation: EngineOperation): boolean {
  switch (operation.kind) {
    case 'value':
    case 'null':
    case 'remove':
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

/** What the store hands the ledger to stage one confirmation. */
export interface StagedProposalInput {
  /** The immutable state the engine derived, which applying the proposal installs. */
  readonly candidate: SessionCandidate;
  /** The blockers applying the change set would add, which is why it staged at all. */
  readonly addedBlockers: readonly FormBlocker[];
  /** The binding the write named, so a host can say which control it came from. */
  readonly binding: FieldRef;
  /**
   * The high-level user writes the caller recorded, used only when the candidate names none.
   *
   * Replacing an assigned array becomes remove/append operations, so the candidate names no
   * value write of its own; the direct control write that asked for the replacement is still the
   * high-level write the session records when the proposal is applied.
   */
  readonly userWrites: readonly FieldRef[];
  /**
   * Reads the delta on its first read.
   *
   * Staging passes the engine's own property through as a thunk rather than a value, so a
   * confirmation a host accepts without inspecting it seals neither report the delta states.
   */
  readonly delta: () => SessionCandidateDelta;
}

/**
 * The staged-write bookkeeping of one session: the one confirmation that waits, its order, and
 * the user-write provenance applying it needs.
 *
 * A session holds one pending proposal: staging a newer one replaces the older, and the older is
 * no longer committable. `sequence` is the monotonic number that states which write is latest,
 * because two proposals derived from one basis are otherwise indistinguishable to a commit, and
 * it keeps counting after the slot is cleared so an old wrapper stays refused rather than
 * reaching the engine's basis check. This owns that state; the store owns what only it can: the
 * interceptor, the engine commit, the repaint and the summary that states the confirmation.
 */
export interface ProposalLedger {
  /**
   * Stages one write as the session's confirmation and answers the proposal a host holds.
   *
   * The sequence advances, the provenance of the high-level user write is recorded against the
   * candidate applying it will commit, and the staged write replaces any confirmation that was
   * already waiting.
   */
  stage(input: StagedProposalInput): WriteProposal;
  /** The one staged write the host is confirming, when one waits. */
  pending(): WriteProposal | undefined;
  /**
   * Ends a confirmation, when one waits.
   *
   * It answers whether a proposal was pending, so the caller drops the summary that stated it
   * exactly when that summary has gone stale.
   */
  retire(): boolean;
  /**
   * Declines one proposal: its candidate and order are cancelled and the slot is retired.
   *
   * Declining anything else writes nothing either. Only a candidate the session was actually
   * confirming becomes uncommittable, because a `propose` dry run is not a confirmation to
   * cancel and an older staged write was already replaced. It answers whether it declined one, so
   * the caller drops the summary that stated the confirmation.
   */
  decline(proposal: Proposal): boolean;
  /**
   * Ends the session's confirmation: its candidate and order are cancelled, then retired.
   *
   * A host still holding the proposal from `onWriteProposed` cannot commit it after teardown,
   * and the ledger stops retaining a candidate and its report for the lifetime of the object. It
   * answers whether a confirmation was retired, exactly as `retire()` does.
   */
  abandon(): boolean;
  /**
   * Whether a proposal is the one the session is currently prepared to commit.
   *
   * A declined candidate is refused even though the engine still holds its derived state. A
   * staged proposal must carry the newest uncancelled sequence, and a proposal from the
   * `propose` door has none: that door asked for a dry run, so it is committable only while no
   * confirmation waits.
   */
  isLatest(proposal: Proposal): boolean;
  /** Whether the pending proposal is this one, by identity or by the sequence it carries. */
  isPending(proposal: Proposal): boolean;
  /** The refusal a superseded proposal earns, naming the order the session holds. */
  supersededRefusal(proposal: Proposal): ProposalRefusal;
  /**
   * The high-level user writes behind the candidate a proposal names.
   *
   * The candidate, not the public wrapper, is the key: a host that reconstructs the wrapper
   * still applies the provenance the session recorded when it staged that exact change set. A
   * combined candidate carrying the held sequence inherits that held write's provenance too; a
   * proposal the `propose` door derived alone falls back to the candidate's own field writes.
   */
  userWritesOf(proposal: Proposal): readonly FieldRef[];
}

/** Opens the staged-write bookkeeping of one session. */
export function createProposalLedger(): ProposalLedger {
  let pending: WriteProposal | undefined;
  let nextSequence = 0;
  /** The newest cancelled order, which also refuses combined candidates the ledger never saw. */
  let cancelledSequence = 0;
  /**
   * The candidates a host declined while they were the pending confirmation.
   *
   * Cleared pending state alone cannot answer "was this write cancelled": the engine still holds
   * the derived candidate, so a sequence that outlived its confirmation would otherwise look
   * committable. A declined candidate is never applied, and the weak set lets it go with the
   * proposal the host stopped holding.
   */
  const declined = new WeakSet<SessionCandidate>();
  /**
   * The high-level user writes behind a staged candidate, keyed by that candidate.
   *
   * The candidate key carries the fact through a reconstructed public wrapper without letting
   * wrapper metadata describe a different change set.
   */
  const provenance = new WeakMap<SessionCandidate, readonly FieldRef[]>();

  function stage(input: StagedProposalInput): WriteProposal {
    nextSequence += 1;
    const { candidate, addedBlockers, binding, userWrites, delta: readDelta } = input;
    // The whole delta, and both report digests inside it, are built when a host reads it. A
    // staged write a host confirms without inspecting seals neither report, so `delta` is the
    // engine's lazy property rather than a value this object computes eagerly.
    const proposal: WriteProposal = Object.freeze({
      outcome: 'proposed',
      operations: candidate.operations,
      candidate,
      addedBlockers,
      get delta(): SessionCandidateDelta {
        return readDelta();
      },
      // Read the candidate's owned, frozen ref rather than aliasing a caller's input object.
      binding,
      sequence: nextSequence,
    });
    const candidateWrites = candidate.operations.flatMap(userWriteRefs);
    provenance.set(candidate, candidateWrites.length > 0 ? candidateWrites : userWrites);
    // One proposal is pending at a time: the newer write replaces the one it supersedes, and the
    // summary states the replacement so a host repaints the confirmation it is now answering.
    pending = proposal;
    return proposal;
  }

  function pendingProposal(): WriteProposal | undefined {
    return pending;
  }

  function retire(): boolean {
    if (pending === undefined) return false;
    pending = undefined;
    return true;
  }

  function isPending(proposal: Proposal): boolean {
    const held = pending;
    if (held === undefined) return false;
    if (proposal.candidate === held.candidate) return true;
    const sequence = sequenceOf(proposal);
    return sequence !== undefined && sequence === held.sequence;
  }

  function decline(proposal: Proposal): boolean {
    const held = pending;
    if (held === undefined || !isPending(proposal)) return false;
    // Mark both known candidates so their unordered wrappers are refused too. Cancelling the
    // order also covers every other combined candidate derived from this confirmation.
    declined.add(held.candidate);
    declined.add(proposal.candidate);
    cancelledSequence = held.sequence;
    retire();
    return true;
  }

  function abandon(): boolean {
    const held = pending;
    return held !== undefined && decline(held);
  }

  function isLatest(proposal: Proposal): boolean {
    if (declined.has(proposal.candidate)) return false;
    const sequence = sequenceOf(proposal);
    if (sequence !== undefined) {
      return sequence === nextSequence && sequence > cancelledSequence;
    }
    return pending === undefined;
  }

  function supersededRefusal(proposal: Proposal): ProposalRefusal {
    const sequence = sequenceOf(proposal);
    // Only a proposal that is actually pending is a newer answer to name. Once the confirmation
    // was applied or declined, a late proposal is refused without claiming another write waits.
    const latest = pending?.sequence;
    return {
      outcome: 'refused',
      code: 'PROPOSAL_SUPERSEDED',
      ...(sequence === undefined ? {} : { sequence }),
      ...(latest === undefined ? {} : { latest }),
    };
  }

  function userWritesOf(proposal: Proposal): readonly FieldRef[] {
    const writes =
      provenance.get(proposal.candidate) ?? proposal.candidate.operations.flatMap(userWriteRefs);
    const held = pending;
    if (
      held === undefined ||
      held.candidate === proposal.candidate ||
      sequenceOf(proposal) !== held.sequence
    ) {
      return writes;
    }
    // A combined proposal derives a new candidate but copies the held proposal's sequence. Carry
    // the held write's high-level provenance across that identity change without repeating a write
    // the candidate already states. The candidate's own list stays in issue order, duplicates
    // included, because the row fold aligns each operation with the lineage it wrote through.
    const inherited =
      provenance.get(held.candidate) ?? held.candidate.operations.flatMap(userWriteRefs);
    if (inherited.length === 0) return writes;
    if (writes.length === 0) return inherited;
    const candidateKeys = new Set(writes.map((ref) => bindingKey(ref.fieldId, ref.rowKey)));
    return [
      ...inherited.filter((ref) => !candidateKeys.has(bindingKey(ref.fieldId, ref.rowKey))),
      ...writes,
    ];
  }

  return {
    stage,
    pending: pendingProposal,
    retire,
    decline,
    abandon,
    isLatest,
    isPending,
    supersededRefusal,
    userWritesOf,
  };
}
