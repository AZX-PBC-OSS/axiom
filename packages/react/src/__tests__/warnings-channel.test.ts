import { createEngine } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, CompiledSchema, FormFieldState } from '@azx-pbc/axiom-runtime';
import { describe, expect, it, vi } from 'vitest';
import type { SessionFormState } from '../session-engine.js';
import { fieldsByIdOf } from '../store/form-state-index.js';
import { createWarningsChannel } from '../store/warnings.js';
import type { FormWarning } from '../store/warnings.js';
import { compiledPresentation } from '../session-source.js';

/**
 * The warnings channel publishes only what moved, and a reset re-derives without re-announcing.
 *
 * Warnings are derived from `(form, presentation)`, so the caches belong to one evaluation and a
 * reset drops them. The published list does not: a live region that heard a warning before the
 * reset must not hear the same one again because the list was rebuilt.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'react_warnings_channel',
  schemaVersion: 1,
  exprVersion: 1,
  context: {
    roots: [
      { path: 'soft', primitive: 'decimal', nullability: 'required' },
      { path: 'hard', primitive: 'decimal', nullability: 'required' },
    ],
  },
  fields: [{ fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' }],
  rules: [
    {
      ruleId: 'r_amount_soft',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'validate.amount_soft',
      expr: {
        kind: 'compare',
        op: '<=',
        args: [
          { kind: 'path', path: 'f_amount' },
          { kind: 'path', path: 'context.soft' },
        ],
      },
    },
    {
      ruleId: 'r_amount_hard',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'validate.amount_hard',
      expr: {
        kind: 'compare',
        op: '<=',
        args: [
          { kind: 'path', path: 'f_amount' },
          { kind: 'path', path: 'context.hard' },
        ],
      },
    },
  ],
};

const ACCESS: readonly AccessEntry[] = [{ fieldId: 'f_amount', access: 'read_write' }];

const PRESENTATION = compiledPresentation(SCHEMA);

/** One record's committed form state, under the limits a host supplied for it. */
interface Form {
  readonly form: SessionFormState;
  readonly byId: ReadonlyMap<string, FormFieldState>;
}

/** The host limits that breach the soft ceiling, the hard one, or neither. */
const LIMITS = {
  soft: { soft: '5', hard: '100' },
  hard: { soft: '100', hard: '5' },
  none: { soft: '100', hard: '100' },
} as const;

function formOf(limits: Readonly<Record<string, string>>): Form {
  const engine = createEngine(SCHEMA, {
    input: { values: { f_amount: '20' }, context: limits, access: ACCESS },
  });
  const form = engine.getFormState();
  return { form, byId: fieldsByIdOf(form) };
}

/** The rule ids one warning list states, in report order. */
function rulesOf(warnings: readonly FormWarning[]): readonly string[] {
  return warnings.map((warning) => (warning.kind === 'validate' ? warning.ruleId : warning.kind));
}

describe('warnings channel', () => {
  it('re-derives after a reset and republishes nothing while the warnings read the same', () => {
    const channel = createWarningsChannel();
    let committed = formOf(LIMITS.soft);
    const readCommitted = (): readonly FormWarning[] =>
      channel.read(committed.form, PRESENTATION, committed.byId);
    const listener = vi.fn();
    channel.subscribe(listener, readCommitted);

    const published = readCommitted();
    expect(rulesOf(published)).toEqual(['r_amount_soft']);
    channel.publish(readCommitted);
    expect(listener).not.toHaveBeenCalled();

    channel.clearDerived();

    // The list a reset rebuilds is the very list the live region already holds.
    expect(readCommitted()).toBe(published);
    channel.publish(readCommitted);
    expect(listener).not.toHaveBeenCalled();

    // Once committed warnings actually change after reset, the channel announces the update.
    committed = formOf(LIMITS.none);
    channel.publish(readCommitted);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(readCommitted()).toEqual([]);
  });

  it('drops committed and candidate derivation caches when derived state is cleared', () => {
    const channel = createWarningsChannel();
    const committed = formOf(LIMITS.soft);
    const fromCommitted = channel.read(committed.form, PRESENTATION, committed.byId);
    const candidate = formOf(LIMITS.hard);
    const owner = { render: 'candidate' };
    const fromCandidate = channel.read(candidate.form, PRESENTATION, candidate.byId, owner);

    channel.clearDerived();

    const nextCommitted = channel.read(committed.form, PRESENTATION, committed.byId);
    expect(nextCommitted).not.toBe(fromCommitted);
    expect(nextCommitted).toEqual(fromCommitted);
    const nextCandidate = channel.read(candidate.form, PRESENTATION, candidate.byId, owner);
    expect(nextCandidate).not.toBe(fromCandidate);
    expect(nextCandidate).toEqual(fromCandidate);
  });

  it('announces a moved warning list exactly once', () => {
    const channel = createWarningsChannel();
    let committed = formOf(LIMITS.soft);
    const readCommitted = (): readonly FormWarning[] =>
      channel.read(committed.form, PRESENTATION, committed.byId);
    const listener = vi.fn();
    channel.subscribe(listener, readCommitted);
    expect(listener).not.toHaveBeenCalled();

    committed = formOf(LIMITS.none);
    expect(readCommitted()).toEqual([]);
    channel.publish(readCommitted);
    expect(listener).toHaveBeenCalledTimes(1);
    channel.publish(readCommitted);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('adopts the list the committed candidate derived, keeping its identity for committed reads', () => {
    const channel = createWarningsChannel();
    const committed = formOf(LIMITS.soft);
    const candidate = { render: 'committed' };

    const fromCandidate = channel.read(committed.form, PRESENTATION, committed.byId, candidate);
    channel.adoptCandidate(candidate);

    expect(channel.read(committed.form, PRESENTATION, committed.byId)).toBe(fromCandidate);
  });

  it('leaves committed reads on their own list when the candidate that derived one was abandoned', () => {
    const channel = createWarningsChannel();
    const committed = formOf(LIMITS.soft);
    const committedWarnings = channel.read(committed.form, PRESENTATION, committed.byId);
    // A render React superseded derived its list from other host limits and never commits.
    const discardedForm = formOf(LIMITS.hard);
    const fromDiscarded = channel.read(discardedForm.form, PRESENTATION, discardedForm.byId, {
      render: 'discarded',
    });
    expect(rulesOf(fromDiscarded)).toEqual(['r_amount_hard']);
    channel.adoptCandidate({ render: 'committed' });

    expect(channel.read(committed.form, PRESENTATION, committed.byId)).toBe(committedWarnings);
    // A committed read of the record that abandoned candidate painted derives its own list.
    expect(channel.read(discardedForm.form, PRESENTATION, discardedForm.byId)).not.toBe(
      fromDiscarded,
    );
  });

  it('releases a listener once however many times its release is called', () => {
    const channel = createWarningsChannel();
    let committed = formOf(LIMITS.soft);
    const readCommitted = (): readonly FormWarning[] =>
      channel.read(committed.form, PRESENTATION, committed.byId);
    const kept = vi.fn();
    const released = vi.fn();
    channel.subscribe(kept, readCommitted);
    const release = channel.subscribe(released, readCommitted);

    release();
    release();

    committed = formOf(LIMITS.none);
    channel.publish(readCommitted);
    expect(kept).toHaveBeenCalledTimes(1);
    expect(released).not.toHaveBeenCalled();
  });

  it('publishes to the subscriptions present when notification starts', () => {
    const channel = createWarningsChannel();
    let committed = formOf(LIMITS.soft);
    const readCommitted = (): readonly FormWarning[] =>
      channel.read(committed.form, PRESENTATION, committed.byId);
    const added = vi.fn();
    const removed = vi.fn();
    let releaseRemoved: (() => void) | undefined;
    const first = vi.fn(() => {
      releaseRemoved?.();
      channel.subscribe(added, readCommitted);
    });
    channel.subscribe(first, readCommitted);
    releaseRemoved = channel.subscribe(removed, readCommitted);

    committed = formOf(LIMITS.none);
    channel.publish(readCommitted);
    expect(first).toHaveBeenCalledTimes(1);
    expect(removed).toHaveBeenCalledTimes(1);
    expect(added).not.toHaveBeenCalled();

    committed = formOf(LIMITS.soft);
    channel.publish(readCommitted);
    expect(first).toHaveBeenCalledTimes(2);
    expect(removed).toHaveBeenCalledTimes(1);
    expect(added).toHaveBeenCalledTimes(1);
  });
});
