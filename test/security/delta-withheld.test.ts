/**
 * Attack: a proposed `CandidateDelta` is a read surface and must never spell a withheld value.
 *
 * `FormHandle.propose` returns a `CandidateDelta` so a confirmation surface can display added or
 * cleared blockers, changed computations, overwritten values, and structural changes before a
 * staged write commits. When a rule reads a masked field through `allowMaskedRead` and fails only
 * in the candidate, its message arguments must stay out of `addedBlockers` and out of the
 * canonical delta; when a masked computed field moves under a candidate proposal, its
 * `changedComputations` entry must mark `withheld: true` rather than spelling `before` or `after`.
 */
import { describe, expect, it } from 'vitest';
import { canonicalizeRestricted, createEngine } from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CandidateDelta,
  CompiledRule,
  CompiledSchema,
  EngineOperation,
  ExprNode,
} from '@azx-pbc/axiom-runtime';

const CANARY = 'CANARY-delta-masked-6b31';

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const string = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });

/** The overlay: one masked field a rule is nonetheless allowed to read. */
const OVERLAY: AccessOverlay = {
  accessVersion: 2,
  defaultAccess: 'read_write',
  allowMaskedRead: ['f_secret'],
  rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
};

const RULES: readonly CompiledRule[] = [
  {
    ruleId: 'r_contract',
    kind: 'validate',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'm.contract',
    // The failure exists only once `f_qty > 5`, so the blocker is *added* by the candidate and
    // the delta has to state it.
    expr: {
      kind: 'if',
      args: [
        { kind: 'compare', op: '>', args: [path('f_qty'), integer(5)] },
        { kind: 'compare', op: '==', args: [path('f_secret'), string('never')] },
        { kind: 'literal', domain: 'boolean', value: true },
      ],
    },
    params: { secret: path('f_secret') },
  },
];

const SCHEMA: CompiledSchema = {
  schemaId: 'security_delta_withheld',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
  ],
  rules: RULES,
  messages: { 'm.contract': { en: 'the value must not be never' } },
};

const WRITE: EngineOperation = {
  kind: 'value',
  ref: { fieldId: 'f_qty' },
  value: 10,
  origin: 'user',
};

/** The delta the proposal states, failing the case when the engine refuses it. */
function proposedDelta(): CandidateDelta {
  const session = createEngine(SCHEMA, {
    input: { values: { f_secret: CANARY, f_qty: 1 }, overlay: OVERLAY },
    ports: {},
  });
  const proposed = session.propose([WRITE]);
  if (proposed.outcome !== 'proposed') {
    throw new Error(`the proposal was refused with ${proposed.code}`);
  }
  return proposed.delta;
}

describe('a delta never spells a value the access answer withheld', () => {
  it('states the added blocker without its message arguments', () => {
    const delta = proposedDelta();

    // The positive control: the blocker this case is about really is in the delta, so "no
    // canary" is an answer about the payload and not about an empty list.
    expect(delta.addedBlockers).toEqual([
      { kind: 'rule', ruleId: 'r_contract', messageKey: 'm.contract', paramsWithheld: true },
    ]);
    expect(canonicalizeRestricted(delta)).not.toContain(CANARY);
  });

  it('marks a masked computed change as withheld without spelling before or after values', () => {
    const computeSchema: CompiledSchema = {
      schemaId: 'security_delta_computed_withheld',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_secret_total', primitive: 'integer', control: 'integer' },
      ],
      rules: [
        {
          ruleId: 'r_compute',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_secret_total',
          evaluateOn: 'client',
          expr: { kind: 'call', op: '*', args: [path('f_qty'), integer(77_777)] },
        },
      ],
    };
    const computeOverlay: AccessOverlay = {
      accessVersion: 2,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_secret_total', access: 'masked' }],
    };
    const session = createEngine(computeSchema, {
      input: { values: { f_qty: 1 }, overlay: computeOverlay },
      ports: {},
    });
    const proposed = session.propose([WRITE]);
    expect(proposed.outcome).toBe('proposed');
    if (proposed.outcome !== 'proposed') return;
    expect(proposed.delta.changedComputations).toEqual([
      { fieldId: 'f_secret_total', withheld: true },
    ]);
    const serialized = canonicalizeRestricted(proposed.delta);
    expect(serialized).not.toContain('77777');
    expect(serialized).not.toContain('777770');
  });
});
