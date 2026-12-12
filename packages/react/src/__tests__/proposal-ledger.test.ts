import { describe, expect, it } from 'vitest';
import type { EngineOperation, FieldRef } from '@azx-pbc/axiom-runtime';
import type { Proposal, StagedProposalInput } from '../store/proposals.js';
import { createProposalLedger, isRecordOperation, sequenceOf } from '../store/proposals.js';
import type { SessionCandidateDelta } from '../session-engine.js';
import { openPending, rebuiltProposal } from './pending-proposal-fixture.js';

/**
 * The staged-write bookkeeping a session keeps: which write it is confirming, the order that says
 * which is newest, and the user-write provenance applying one carries.
 *
 * These cases drive the ledger directly, because the facts under test are the ledger's: the store
 * owns the interceptor, the engine commit and the summary, and its own suite proves the wiring.
 */

const PLAN_GOLD: readonly EngineOperation[] = [
  { kind: 'value', ref: { fieldId: 'f_plan' }, value: 'gold', origin: 'user' },
];

const PLAN_SILVER: readonly EngineOperation[] = [
  { kind: 'value', ref: { fieldId: 'f_plan' }, value: 'silver', origin: 'user' },
];

const FLAG_TYPED: readonly EngineOperation[] = [
  { kind: 'value', ref: { fieldId: 'f_flag' }, value: 'typed', origin: 'user' },
];

/**
 * The wrapper the `propose` door derives for one change set, over the shared fixture session.
 *
 * It is the real producer of an unordered proposal: no sequence, the candidate's own operations,
 * and a delta the engine builds on first read.
 */
function proposed(operations: readonly EngineOperation[]): Proposal {
  const store = openPending();
  const proposal = store.handle().propose(operations);
  if (proposal.outcome === 'refused') {
    throw new Error(`the fixture refused the change set with ${proposal.code}`);
  }
  return proposal;
}

/** What the store hands the ledger to stage one confirmation over `proposal`. */
function stageInput(
  proposal: Proposal,
  overrides: {
    readonly binding?: FieldRef;
    readonly userWrites?: readonly FieldRef[];
    readonly delta?: () => SessionCandidateDelta;
  } = {},
): StagedProposalInput {
  return {
    candidate: proposal.candidate,
    addedBlockers: proposal.addedBlockers,
    binding: overrides.binding ?? { fieldId: 'f_plan' },
    userWrites: overrides.userWrites ?? [],
    delta: overrides.delta ?? ((): SessionCandidateDelta => proposal.delta),
  };
}

describe('staging a write', () => {
  it('installs the newest confirmation and keeps its order counting after it retires', () => {
    const ledger = createProposalLedger();
    expect(ledger.pending()).toBeUndefined();

    const first = ledger.stage(stageInput(proposed(PLAN_GOLD)));
    expect(first.sequence).toBe(1);
    expect(ledger.pending()).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);
    expect(first.binding).toEqual({ fieldId: 'f_plan' });

    const second = ledger.stage(stageInput(proposed(PLAN_SILVER)));
    expect(second.sequence).toBe(2);
    expect(ledger.pending()).toBe(second);
    // The newer write is the one the session is prepared to commit; the older is not.
    expect(ledger.isLatest(second)).toBe(true);
    expect(ledger.isLatest(first)).toBe(false);
    expect(ledger.supersededRefusal(first)).toEqual({
      outcome: 'refused',
      code: 'PROPOSAL_SUPERSEDED',
      sequence: 1,
      latest: 2,
    });

    expect(ledger.retire()).toBe(true);
    expect(ledger.pending()).toBeUndefined();
    // Nothing waits, so there is nothing to retire and no newer answer to name.
    expect(ledger.retire()).toBe(false);
    const late = ledger.supersededRefusal(first);
    expect(late).not.toHaveProperty('latest');
    expect(late).toMatchObject({ sequence: 1 });

    // The order keeps counting once the slot is cleared, so a wrapper that outlived its
    // confirmation stays refused rather than reaching the engine's basis check.
    const third = ledger.stage(stageInput(proposed(PLAN_GOLD)));
    expect(third.sequence).toBe(3);
    expect(ledger.isLatest(first)).toBe(false);
    expect(ledger.isLatest(third)).toBe(true);
  });

  it('reads the delta only when the host asks for it, and never while staging', () => {
    const ledger = createProposalLedger();
    const derived = proposed(PLAN_GOLD);
    let reads = 0;
    const staged = ledger.stage(
      stageInput(derived, {
        delta: () => {
          reads += 1;
          return derived.delta;
        },
      }),
    );

    // Staging states the confirmation without sealing either report the delta carries.
    expect(reads).toBe(0);
    expect(staged.delta).toBe(derived.delta);
    expect(reads).toBe(1);
    // The candidate's operations are the change set, not whatever a caller passed alongside.
    expect(staged.operations).toBe(derived.candidate.operations);
  });
});

describe('declining a proposal', () => {
  it('marks the pending candidate declined, and answers whether it declined one', () => {
    const ledger = createProposalLedger();
    const staged = ledger.stage(stageInput(proposed(PLAN_GOLD)));

    expect(ledger.isPending(staged)).toBe(true);
    expect(ledger.decline(staged)).toBe(true);
    expect(ledger.pending()).toBeUndefined();
    // The retired write is refused twice over: it is no longer pending, and its candidate was
    // declined, so a host still holding it cannot commit the cancelled write.
    expect(ledger.isLatest(staged)).toBe(false);
    expect(ledger.decline(staged)).toBe(false);

    const next = ledger.stage(stageInput(proposed(PLAN_SILVER)));
    expect(next.sequence).toBe(2);
    expect(ledger.isLatest(next)).toBe(true);
  });

  it('declines the pending confirmation through a rebuilt wrapper that omits its order', () => {
    const ledger = createProposalLedger();
    const staged = ledger.stage(stageInput(proposed(PLAN_GOLD)));
    const rebuilt = rebuiltProposal(staged);

    expect(sequenceOf(rebuilt)).toBeUndefined();
    expect(ledger.isPending(rebuilt)).toBe(true);
    // Without an order to claim, the wrapper is not the write the session would take as latest.
    expect(ledger.isLatest(rebuilt)).toBe(false);

    expect(ledger.decline(rebuilt)).toBe(true);
    expect(ledger.pending()).toBeUndefined();
    expect(ledger.isLatest(staged)).toBe(false);
  });

  it('leaves the pending confirmation standing when declining an older or an unstaged proposal', () => {
    const ledger = createProposalLedger();
    const older = ledger.stage(stageInput(proposed(PLAN_GOLD)));
    const newest = ledger.stage(stageInput(proposed(PLAN_SILVER)));
    const dryRun = proposed(FLAG_TYPED);

    expect(ledger.decline(older)).toBe(false);
    expect(ledger.decline(dryRun)).toBe(false);
    expect(ledger.pending()).toBe(newest);
    expect(ledger.isLatest(newest)).toBe(true);
    // A dry run is not a confirmation to cancel: once nothing waits it is committable again.
    expect(ledger.isLatest(dryRun)).toBe(false);
    expect(ledger.retire()).toBe(true);
    expect(ledger.isLatest(dryRun)).toBe(true);
  });

  it('ends the session confirmation and marks its candidate declined', () => {
    const ledger = createProposalLedger();
    const staged = ledger.stage(stageInput(proposed(PLAN_GOLD)));

    expect(ledger.abandon()).toBe(true);
    expect(ledger.pending()).toBeUndefined();
    expect(ledger.isLatest(staged)).toBe(false);
    expect(ledger.retire()).toBe(false);
    expect(ledger.abandon()).toBe(false);
  });
});

describe('the provenance an applied proposal records', () => {
  const container: FieldRef = { fieldId: 'f_plan' };
  const offered: FieldRef = { fieldId: 'f_cores' };

  it('prefers the candidate-owned user write over the high-level write offered beside it', () => {
    const ledger = createProposalLedger();
    const staged = ledger.stage(stageInput(proposed(PLAN_GOLD), { userWrites: [offered] }));

    expect(ledger.userWritesOf(staged)).toEqual([{ fieldId: 'f_plan' }]);
  });

  it('falls back to the high-level write when the candidate names none, through a rebuilt wrapper', () => {
    const ledger = createProposalLedger();
    // A system-origin write is the runtime's own, so the candidate names no user write for the
    // container a host replaced.
    const captured = proposed([
      { kind: 'value', ref: { fieldId: 'f_plan' }, value: 'gold', origin: 'system' },
    ]);
    const staged = ledger.stage(stageInput(captured, { userWrites: [container] }));

    expect(ledger.userWritesOf(staged)).toEqual([container]);
    // Provenance is keyed by the candidate, so a wrapper the host rebuilt still applies it.
    expect(ledger.userWritesOf(rebuiltProposal(staged))).toEqual([container]);
  });

  it('answers a proposal the propose door derived from its own field writes', () => {
    const ledger = createProposalLedger();

    expect(ledger.userWritesOf(proposed(PLAN_GOLD))).toEqual([{ fieldId: 'f_plan' }]);
    expect(
      ledger.userWritesOf(
        proposed([{ kind: 'value', ref: { fieldId: 'f_flag' }, value: 'ok', origin: 'sync' }]),
      ),
    ).toEqual([]);
  });
});

describe('the order a proposal claims', () => {
  it('reads a staged order and treats a rebuilt wrapper as unordered', () => {
    const ledger = createProposalLedger();
    const staged = ledger.stage(stageInput(proposed(PLAN_GOLD)));

    expect(sequenceOf(staged)).toBe(1);
    expect(sequenceOf(ledger.stage(stageInput(proposed(PLAN_SILVER))))).toBe(2);
    expect(sequenceOf(rebuiltProposal(staged))).toBeUndefined();
  });

  it('ignores an order the proposal does not state as a number', () => {
    const ledger = createProposalLedger();
    // A host rebuilds the wrapper and states the member as data: the type does not declare it, so
    // a guard, not the type, decides whether an order is claimed.
    const invented: Proposal = Object.assign(rebuiltProposal(proposed(PLAN_GOLD)), {
      sequence: 'newest',
    });

    expect(sequenceOf(invented)).toBeUndefined();
    expect(ledger.isLatest(invented)).toBe(true);
  });
});

describe('the operations a write moves', () => {
  it.each<[string, EngineOperation, boolean]>([
    [
      'a value write is a record write',
      { kind: 'value', ref: { fieldId: 'f_plan' }, value: 'gold', origin: 'user' },
      true,
    ],
    [
      'a null write is a record write',
      { kind: 'null', ref: { fieldId: 'f_plan' }, origin: 'user' },
      true,
    ],
    [
      'a remove write is a record write',
      { kind: 'remove', ref: { fieldId: 'f_plan' }, origin: 'system' },
      true,
    ],
    [
      'an append is a record write',
      { kind: 'append', fieldId: 'f_rows', value: 'one', origin: 'user' },
      true,
    ],
    [
      'an insert is a record write',
      { kind: 'insert', fieldId: 'f_rows', index: 0, value: 'one', origin: 'user' },
      true,
    ],
    [
      'a removeRow is a record write',
      { kind: 'removeRow', fieldId: 'f_rows', rowKey: 'r1', origin: 'user' },
      true,
    ],
    [
      'a move is a record write',
      { kind: 'move', fieldId: 'f_rows', rowKey: 'r1', toIndex: 0, origin: 'user' },
      true,
    ],
    [
      'a context change is a session input',
      { kind: 'context', root: 'visit_sequence', value: 2 },
      false,
    ],
    ['an env change is a session input', { kind: 'env', env: { tier: 'server' } }, false],
    [
      'an access change is a session input',
      { kind: 'access', overlay: { accessVersion: 1, defaultAccess: 'read_only', rules: [] } },
      false,
    ],
  ])('%s', (_label, operation, expected) => {
    expect(isRecordOperation(operation)).toBe(expected);
  });
});
