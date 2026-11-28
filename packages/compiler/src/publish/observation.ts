import { isRuleKind, isWireValue } from '@azx-pbc/axiom-runtime';
import type { Observation, RuleKind } from '@azx-pbc/axiom-runtime';
import { isOutcome, isVectorScreenOutcome } from '../scenarios/vocabulary.js';

/**
 * The one reading of an embedded vector's `expected` member into the runtime's tagged
 * observation.
 *
 * A vector states three different things with one member: an outcome (`PASS`), a screen's own
 * outcome (`SCREEN_REFER`) or a writer's value (any canonical wire value, `null` included). The
 * tag is derived here rather than at each caller, so publish readiness and the CLI's verdict
 * cannot disagree about what a vector claims. `SCREEN_*` names a screen rule's outcome and
 * states nothing about a rule of another kind; a value states nothing about a rule that decides
 * an outcome. Both are refusals carrying the wording the CLI prints, so the two paths refuse one
 * document identically.
 */
export type ExpectedObservation =
  | { readonly ok: true; readonly observation: Observation }
  | { readonly ok: false; readonly detail: string };

/** Whether a rule kind is one whose expectation is the value it produced. */
function isWriterKind(kind: RuleKind): boolean {
  return kind === 'compute' || kind === 'defaultCompute';
}

/**
 * Reads one vector's expectation against the rule kind that states it.
 *
 * The kind arrives as text because a document is untrusted: the closed metaschema proves the
 * kind, but a hand-assembled document reaches here too, so an unknown kind is read as
 * `validate` — the kind whose expectation is an outcome — rather than trusted.
 */
export function observationOfExpected(kind: string, expected: unknown): ExpectedObservation {
  const ruleKind: RuleKind = isRuleKind(kind) ? kind : 'validate';
  if (typeof expected === 'string' && isOutcome(expected)) {
    return { ok: true, observation: { kind: 'outcome', outcome: expected } };
  }
  if (typeof expected === 'string' && isVectorScreenOutcome(expected)) {
    if (ruleKind !== 'screen') {
      return {
        ok: false,
        detail: `a \`${ruleKind}\` rule has no screen outcome, so ${JSON.stringify(expected)} states nothing about it`,
      };
    }
    return { ok: true, observation: { kind: 'screen', outcome: expected } };
  }
  if (typeof expected === 'boolean' && !isWriterKind(ruleKind)) {
    return { ok: true, observation: { kind: 'outcome', outcome: expected ? 'PASS' : 'FAIL' } };
  }
  if (!isWriterKind(ruleKind)) {
    return {
      ok: false,
      detail: `a \`${ruleKind}\` rule asserts an outcome, not ${JSON.stringify(expected)}`,
    };
  }
  if (!isWireValue(expected)) {
    return { ok: false, detail: `${JSON.stringify(expected)} is not a canonical wire value` };
  }
  // A writer fires by producing a value, and an authored `null` is a value it produced.
  return { ok: true, observation: { kind: 'value', value: expected } };
}
