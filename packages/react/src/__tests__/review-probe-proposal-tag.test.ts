import { describe, expect, it } from 'vitest';
import { assertNever } from '@azx-pbc/axiom-runtime';
import type { EngineOperation } from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';
import { HOOKS_ACCESS, HOOKS_SCHEMA, HOOKS_VALUES } from './hooks-fixture.js';

/**
 * Review probe: `FormHandle.propose` judged against the runtime door it wraps.
 *
 * `Engine.propose` answers a tagged `ProposedCandidate` (`outcome: 'proposed'`, `engine/index.ts`),
 * so a host that branches on `outcome` covers every arm of `CandidateOutcome`. `FormHandle.propose`
 * answers the same operation and the same facts through `Proposal | SessionRefusal`, where only
 * the refusal arm carries `outcome`. A host therefore cannot switch on the union; it writes
 * `'outcome' in value` by hand, which is what both shipped configurator examples
 * (`examples/shared/src/configurator.tsx`, `examples/mobile-rn-expo/src/configurator.tsx`) and
 * this package's own `propose-apply.test.ts` each do.
 *
 * The probe states the contract the runtime door already meets: a value with arms names its arm
 * with a literal tag, so a `switch` over it can be exhaustive.
 */

function open(): FormStore {
  return new FormStore(
    { compiled: HOOKS_SCHEMA, initialValues: HOOKS_VALUES, access: HOOKS_ACCESS },
    'test',
  );
}

const OPERATIONS: readonly EngineOperation[] = [
  { kind: 'value', ref: { fieldId: 'f_name' }, value: 'Grace', origin: 'user' },
];

describe('a proposed change set names its own arm', () => {
  it('answers the tag the engine door already uses for the same answer', () => {
    const proposed = open().handle().propose(OPERATIONS);
    expect(proposed).toHaveProperty('outcome', 'proposed');
    const summary = ((): string => {
      switch (proposed.outcome) {
        case 'proposed':
          return `proposed:${String(proposed.operations.length)}`;
        case 'refused':
          return `refused:${proposed.code}`;
        default:
          return assertNever(proposed);
      }
    })();
    expect(summary).toBe('proposed:1');
  });
});
