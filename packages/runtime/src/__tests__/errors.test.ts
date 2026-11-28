import { describe, expect, it } from 'vitest';
import { AxiomError, assertNever } from '@azx-pbc/axiom-runtime';

/**
 * A defect report names the variant, never the value. `assertNever` is the last arm of an
 * exhaustive switch, so the value it receives is whatever a new union member carried — a
 * record that may hold respondent data. The refusal states the `kind` tag or the value
 * type, and the value itself never reaches the message a log would quote.
 */
describe('assertNever', () => {
  it('names the kind tag of an unreachable variant', () => {
    let refusal: unknown;
    try {
      assertNever({ kind: 'validate', payload: 'sensitive' } as never);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(AxiomError);
    expect((refusal as AxiomError).message).toContain('kind validate');
    expect((refusal as AxiomError).message).not.toContain('sensitive');
  });

  it('names the type when the variant carries no kind tag', () => {
    let refusal: unknown;
    try {
      assertNever('oops' as never);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(AxiomError);
    expect((refusal as AxiomError).message).toContain('type string');
    expect((refusal as AxiomError).message).not.toContain('oops');
  });

  it('never serializes the value it was given', () => {
    const held = { kind: 'compute' as const, nested: { deep: [1, 2, 3] } };
    let refusal: unknown;
    try {
      assertNever(held as never);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(AxiomError);
    const message = (refusal as AxiomError).message;
    expect(message).toContain('kind compute');
    expect(message).not.toContain('[1, 2, 3]');
    expect(message).not.toContain('nested');
  });
});
