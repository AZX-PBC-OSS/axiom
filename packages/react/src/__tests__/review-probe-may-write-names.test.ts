import { describe, expect, it } from 'vitest';
import { createAccessResolver, describeFormState } from '@azx-pbc/axiom-runtime';
import type { AccessEntry } from '@azx-pbc/axiom-runtime';
import { HOOKS_SCHEMA, HOOKS_VALUES } from './hooks-fixture.js';

/**
 * Review probe: the two published answers to "may the user write this binding".
 *
 * The runtime root publishes `createAccessResolver`, described as "What a UI binding needs to
 * know about one field under a host projection" (`eval/access/projection.ts`), whose
 * `FieldAccessState.writable` is the access-level answer. It also publishes `evaluateForm`,
 * whose `FormFieldState.fillable` is the composite answer the React bindings republish as
 * `FieldProps.mayWrite`: access plus the `enabled` rules plus the facts the engine refuses
 * before it (a writer owns the value, the field is a `signature_ref`) plus visibility.
 *
 * The two names read as one question. This probe states both answers for one binding whose
 * access permits a write and whose value a `compute` rule owns, so the difference is visible
 * and the door that a host painting its own control reaches for first is nameable.
 */

const WRITABLE: readonly AccessEntry[] = [{ fieldId: 'f_total', access: 'read_write' }];

describe('the two published may-write answers', () => {
  it('says a computed binding is writable through the access projection', () => {
    const state = createAccessResolver(WRITABLE, undefined).field({ fieldId: 'f_total' });
    expect(state.writable).toBe(true);
  });

  it('says the same binding is not fillable through the derived form state', () => {
    const form = describeFormState(HOOKS_SCHEMA, { values: HOOKS_VALUES, access: WRITABLE });
    const field = form.fields.find((candidate) => candidate.fieldId === 'f_total');
    expect(field?.fillable).toBe(false);
  });
});
