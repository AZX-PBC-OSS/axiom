import { describe, expect, it } from 'vitest';
import { sealsPerformed } from '@azx-pbc/axiom-runtime/testing';
import type { AccessEntry, CompiledSchema, ExprNode } from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';
import type { WriteProposal } from '../form-store.js';

/**
 * A staged write seals nothing until a host reads what the seal is for.
 *
 * The pre-change `propose` sealed the candidate report and the committed report eagerly, so a
 * store that staged a write and a host that never read the delta paid two canonicalisations and
 * two hashes of the whole report body. The measured before number is those two seals; the cases
 * below assert zero for an unread staged write and exactly the two when the delta is read.
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const string = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });
const atLeast = (left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op: '>=',
  args: [left, right],
});

const SCHEMA: CompiledSchema = {
  schemaId: 'react_staged_write_seal_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_cores', primitive: 'integer', control: 'integer' },
    {
      fieldId: 'f_plan',
      primitive: 'string',
      control: 'select',
      options: [
        {
          code: 'gold',
          labelKey: 'm.gold',
          availableWhen: atLeast(path('f_cores'), integer(8)),
          unavailableMessageKey: 'm.reason',
          unavailableParams: { cores: path('f_cores') },
          suggests: [
            {
              labelKey: 'm.alt.gold',
              operations: [{ kind: 'value', ref: { fieldId: 'f_plan' }, value: string('bronze') }],
            },
          ],
        },
        {
          code: 'silver',
          labelKey: 'm.silver',
          availableWhen: atLeast(path('f_cores'), integer(4)),
          unavailableMessageKey: 'm.reason',
          unavailableParams: { cores: path('f_cores') },
          suggests: [
            {
              labelKey: 'm.alt.silver',
              operations: [{ kind: 'value', ref: { fieldId: 'f_plan' }, value: string('bronze') }],
            },
          ],
        },
        { code: 'bronze', labelKey: 'm.bronze' },
      ],
    },
  ],
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_cores', access: 'read_write' },
  { fieldId: 'f_plan', access: 'read_write' },
];

function open(): {
  readonly store: FormStore;
  readonly proposals: WriteProposal[];
} {
  const store = new FormStore(
    { compiled: SCHEMA, initialValues: { f_cores: 0, f_plan: 'bronze' }, access: ACCESS },
    'staged-seal',
  );
  const proposals: WriteProposal[] = [];
  store.interceptWrites((proposal) => proposals.push(proposal));
  return { store, proposals };
}

describe('a staged write a host never reads', () => {
  it('seals nothing, states the confirmation, and seals both reports only when the delta is read', () => {
    const { store, proposals } = open();
    const before = sealsPerformed();

    expect(store.handle().setValue('f_plan', 'gold')).toEqual({ outcome: 'queued' });

    // The staged write derived a candidate and decided it offers an alternative without sealing
    // either report. Before the change this was 2: the candidate report and the committed one.
    expect(sealsPerformed() - before).toBe(0);
    expect(proposals).toHaveLength(1);

    // Reading the summary states the pending confirmation; it reads no report digest either.
    const summary = store.handle().getState();
    const [pending] = proposals;
    if (pending === undefined) throw new Error('the write was not staged');
    expect(summary.pendingProposal).toEqual({
      sequence: pending.sequence,
      binding: { fieldId: 'f_plan' },
    });
    expect(sealsPerformed() - before).toBe(0);

    const [proposal] = proposals;
    if (proposal === undefined) throw new Error('the write was not staged');

    // Reading the delta is the one read that needs both report digests, and it seals each once.
    const delta = proposal.delta;
    expect(sealsPerformed() - before).toBe(2);
    expect(delta.addedBlockers).toMatchObject([
      { kind: 'unavailableOption', fieldId: 'f_plan', code: 'gold' },
    ]);

    // The delta is a property of the immutable candidate, so a second read seals nothing.
    const afterDelta = sealsPerformed();
    expect(proposal.delta).toBeDefined();
    expect(sealsPerformed() - afterDelta).toBe(0);
  });
});

describe('a newer staged write', () => {
  it('replaces the pending proposal without sealing, and each delta keeps its own change set', () => {
    const { store, proposals } = open();

    store.handle().setValue('f_plan', 'gold');
    const [first] = proposals;
    if (first === undefined) throw new Error('the first write was not staged');
    // The first delta seals the committed report and its own candidate: 2.
    const firstDelta = first.delta;
    expect(firstDelta.addedBlockers).toMatchObject([{ kind: 'unavailableOption', code: 'gold' }]);

    const before = sealsPerformed();
    store.handle().setValue('f_plan', 'silver');

    // Replacing the confirmation stages a new candidate without sealing either report.
    expect(sealsPerformed() - before).toBe(0);
    expect(proposals).toHaveLength(2);
    const [, second] = proposals;
    if (second === undefined) throw new Error('the second write was not staged');
    expect(store.handle().getState().pendingProposal).toEqual({
      sequence: second.sequence,
      binding: { fieldId: 'f_plan' },
    });

    // The newer delta seals its candidate over the base the first read already sealed: one seal,
    // not a second canonicalisation of the unchanged committed report.
    const secondDelta = second.delta;
    expect(sealsPerformed() - before).toBe(1);
    expect(secondDelta.addedBlockers).toMatchObject([
      { kind: 'unavailableOption', code: 'silver' },
    ]);
    // The superseded proposal still describes the change set it was derived for.
    expect(first.delta.addedBlockers).toMatchObject([{ kind: 'unavailableOption', code: 'gold' }]);
  });
});

describe('a proposal a host dry-runs', () => {
  it('states the added blockers without sealing, and seals both reports on the first delta read', () => {
    const { store } = open();
    const before = sealsPerformed();

    const proposal = store
      .handle()
      .propose([{ kind: 'value', ref: { fieldId: 'f_plan' }, value: 'gold', origin: 'user' }]);
    if (proposal.outcome === 'refused') throw new Error('the dry run was refused');

    // The public door used to materialise the delta, so a dry run that only read the blockers or
    // the candidate paid both report seals.
    expect(sealsPerformed() - before).toBe(0);
    expect(proposal.addedBlockers).toMatchObject([
      { kind: 'unavailableOption', fieldId: 'f_plan', code: 'gold' },
    ]);

    expect(proposal.delta.addedBlockers).toMatchObject([
      { kind: 'unavailableOption', code: 'gold' },
    ]);
    expect(sealsPerformed() - before).toBe(2);
    // The delta is memoised on the same candidate, so a second read seals nothing.
    expect(proposal.delta).toBeDefined();
    expect(sealsPerformed() - before).toBe(2);
  });
});
