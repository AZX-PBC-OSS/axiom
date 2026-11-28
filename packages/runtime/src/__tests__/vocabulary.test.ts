import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EVALUATION_TIER,
  DEFAULT_EVIDENCE_TIER,
  isRuleKind,
  isTier,
  RULE_KINDS,
  TIERS,
} from '@azx-pbc/axiom-runtime';
import type { RuleKind, Tier } from '@azx-pbc/axiom-runtime';

/**
 * The two closed vocabularies a rule and an artifact are stated in.
 *
 * `RULE_KINDS` and `TIERS` are the one place each list is written: the types derive from them and
 * every reader — `isRuleKind`, the runtime's `no_blocking`, the compiler's cross-checks, the
 * artifact target, the evaluation environment and the publish environment — imports them instead
 * of spelling the members again. A member added to a tuple is one edit, and the exhaustive
 * switches over the derived type fail typecheck until they account for it.
 */

/** The tuple is assignable to the derived type and the type to the tuple, in both directions. */
const EVERY_KIND: readonly RuleKind[] = RULE_KINDS;
const EVERY_TIER: readonly Tier[] = TIERS;

describe('one rule-kind vocabulary', () => {
  it('states every kind once', () => {
    expect(EVERY_KIND).toEqual(RULE_KINDS);
    expect(new Set(RULE_KINDS).size).toBe(RULE_KINDS.length);
  });

  it('accepts every kind the tuple states and refuses a text outside it', () => {
    for (const kind of RULE_KINDS) expect(isRuleKind(kind), kind).toBe(true);
    // The planted ninth kind: a reader that kept its own list would answer `true` here only if
    // that list also grew, and the tuple would then fail the duplicate/typecheck gate instead.
    expect(isRuleKind('assignment')).toBe(false);
    expect(isRuleKind('VALIDATE')).toBe(false);
    expect(isRuleKind('')).toBe(false);
  });
});

describe('one tier vocabulary, two doors', () => {
  it('states both tiers once, with each door’s default among them', () => {
    expect(EVERY_TIER).toEqual(TIERS);
    expect(new Set(TIERS).size).toBe(2);
    // The local evaluation door is fail-closed; the evidence doors run server artifacts. Both
    // defaults are members of the one tuple, so a third spelling cannot appear.
    expect(DEFAULT_EVALUATION_TIER).toBe('client');
    expect(DEFAULT_EVIDENCE_TIER).toBe('server');
    expect(isTier(DEFAULT_EVALUATION_TIER)).toBe(true);
    expect(isTier(DEFAULT_EVIDENCE_TIER)).toBe(true);
  });

  it('accepts every tier the tuple states and refuses a text outside it', () => {
    for (const tier of TIERS) expect(isTier(tier), tier).toBe(true);
    expect(isTier('device')).toBe(false);
    expect(isTier('Server')).toBe(false);
    expect(isTier(undefined)).toBe(false);
    expect(isTier(1)).toBe(false);
  });
});
