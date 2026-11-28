/**
 * An AI agent filling a form it has never seen: the loop, and the invariants that make it safe.
 *
 * The agent reads `describeFormState()` each turn and writes only what the derived state says it
 * may. Five invariants make the loop falsifiable rather than merely plausible: every write
 * target was `fillable` at the moment of the write and was issued as a `user` write, and a `user`
 * write to a field the overlay does not make fillable is refused; the loop applies every answer
 * exactly once, so it terminates inside the answer count; a `user` write to the declared
 * signature is refused and leaves the value unchanged; the handoff set is exactly the checks the
 * agent cannot finish; and no withheld value ever appears in the state the agent reads.
 */
import {
  canonicalizeRestricted,
  createEngine,
  describeFormState,
  exportSubmission,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  Engine,
  EngineOutcome,
  EvaluationInput,
  FormState,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type { Fixture } from '../artifacts.js';
import type { ClaimResult } from '../claim.js';
import { claim } from '../claim.js';
import { withOverlay } from './input.js';

export interface AgentHandoff {
  /** The checks a device could not decide: their rule identifiers, sorted. */
  readonly deferredRules: readonly string[];
  /** The required fields the agent may not fill at all. */
  readonly unfillableRequired: readonly string[];
}

export interface AgentProof {
  readonly claims: readonly ClaimResult[];
  readonly iterations: number;
  readonly handoff: AgentHandoff;
  readonly ready: boolean;
}

/** What the agent may do to the form: fill anything, read nothing masked, never sign. */
const AGENT_OVERLAY: AccessOverlay = {
  accessVersion: 3,
  defaultAccess: 'read_write',
  rules: [
    { kind: 'exact', match: 'f_signature', access: 'read_only' },
    { kind: 'exact', match: 'f_reviewer_note', access: 'masked' },
  ],
};

/** One answer the agent would give: a value it sets, or a row it appends to an array. */
type Answer =
  | { readonly fieldId: string; readonly write: 'set'; readonly value: WireValue }
  | { readonly fieldId: string; readonly write: 'append'; readonly value: WireValue };

/** The answers the agent has for this form, in the order it tries them. */
const ANSWERS: readonly Answer[] = [
  { fieldId: 'f_response_ref', write: 'set', value: 'resp-9001' },
  { fieldId: 'f_visit_rating', write: 'set', value: 4 },
  { fieldId: 'f_wait_likert', write: 'set', value: 2 },
  { fieldId: 'f_value_likert', write: 'set', value: 5 },
  { fieldId: 'f_favourites', write: 'append', value: 'cheddar' },
  { fieldId: 'f_ranking', write: 'set', value: ['cheddar'] },
  // The pet branch is answered last: the two addendum fields exist only once this is true.
  { fieldId: 'f_has_pet', write: 'set', value: true },
  { fieldId: 'f_pet_name', write: 'set', value: 'Tibbles' },
  {
    fieldId: 'f_pet_document',
    write: 'append',
    value: {
      id: 'm10',
      sha256: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      mime: 'image/png',
      byteSize: 2048,
      tags: ['addendum'],
      status: 'CAPTURED',
    },
  },
];

/** The identity the record is bound to; the agent only reads it. */
const CONTEXT = {
  oid: 'case_88',
  sub: 'person_9',
  role: 'RESPONDENT',
} satisfies Readonly<Record<string, string>>;

/** The signature the host's capture ceremony applies, which no agent may produce. */
const HOST_SIGNATURE = {
  id: 'sig_agent',
  mediaRefId: 'm9',
  signerRole: 'RESPONDENT',
  signedAt: '2026-09-12T10:00:00.000Z',
  schemaVersion: 1,
  coveredTargets: [{ fieldId: 'f_visit_rating' }, { fieldId: 'f_pet_name' }],
  dataHash: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
  status: 'SIGNED',
} satisfies Readonly<Record<string, unknown>>;

function fieldOf(form: FormState, fieldId: string): FormState['fields'][number] | undefined {
  return form.fields.find((entry) => entry.fieldId === fieldId);
}

/** The answers still available for the fields this state leaves blank and fillable. */
function outstandingAnswers(form: FormState): readonly Answer[] {
  return ANSWERS.filter((answer) => {
    const field = fieldOf(form, answer.fieldId);
    return field !== undefined && field.fillable && field.value.kind === 'absent';
  });
}

/** The checks no device decided, by rule identifier. */
function deferredRules(form: FormState): readonly string[] {
  return form.report.rules
    .filter((rule) => rule.status === 'DEFERRED' || rule.status === 'UNKNOWN')
    .map((rule) => rule.ruleId)
    .sort();
}

/** The required fields no answer can satisfy on this device. */
function unfillableRequired(form: FormState): readonly string[] {
  return form.fields
    .filter((entry) => entry.required && !entry.fillable)
    .map((entry) => entry.fieldId)
    .sort();
}

/** The state the agent reads: the derived form of what it has written so far. */
function readState(fixture: Fixture, engine: Engine, input: EvaluationInput): FormState {
  return describeFormState(
    fixture.artifact,
    withOverlay(input, AGENT_OVERLAY, engine.values()),
    fixture.vector.env,
  );
}

export function proveAgent(fixture: Fixture): AgentProof {
  const seed: EvaluationInput = {
    values: { f_reviewer_note: 'internal note the device may not read' },
    context: CONTEXT,
  };
  const ports = { idFactory: (): string => 'row_agent' };
  const engine = createEngine(fixture.artifact, { input: seed, env: fixture.vector.env, ports });
  engine.setAccess(AGENT_OVERLAY);

  // A known non-fillable field: the overlay masks the reviewer note, so a user write must be
  // refused by the runtime's write predicate rather than silently accepted and shown back.
  const masked = fieldOf(readState(fixture, engine, seed), 'f_reviewer_note');
  const maskedWrite = engine.setValue({ fieldId: 'f_reviewer_note' }, 'rewritten', 'user');

  const writes: string[] = [];
  const violations: string[] = [];

  const fieldCount = fixture.artifact.fields.length;
  let iterations = 0;
  for (; iterations <= fieldCount; iterations += 1) {
    const form = readState(fixture, engine, seed);
    const [answer] = outstandingAnswers(form);
    if (answer === undefined) break;
    // Invariant 1: the derived state is the permission. A field that is not fillable is never
    // a write target, however tempting the gap looks.
    const target = fieldOf(form, answer.fieldId);
    if (target?.fillable !== true) {
      violations.push(`${answer.fieldId} was not fillable`);
      break;
    }
    const written: EngineOutcome =
      answer.write === 'append'
        ? engine.append(answer.fieldId, answer.value, 'user')
        : engine.setValue({ fieldId: answer.fieldId }, answer.value, 'user');
    if (written.outcome !== 'committed') {
      violations.push(`${answer.fieldId} refused with ${written.outcome}`);
      break;
    }
    writes.push(answer.fieldId);
  }

  // The host's own capture ceremony supplies the signature; a `user` write never may, however
  // well formed the value is — the refusal is about the origin, not the shape.
  const beforeSignature = engine.getField('f_signature').value;
  const forged = engine.setValue({ fieldId: 'f_signature' }, HOST_SIGNATURE, 'user');
  const afterSignature = engine.getField('f_signature').value;
  const hostSigned = engine.setValue({ fieldId: 'f_signature' }, HOST_SIGNATURE, 'system');
  // A second session that grants every field still refuses the user's signature. Without it the
  // claim would hold on the agent overlay's own `read_only` rule and would keep holding if the
  // field stopped being a `signature_ref` — the primitive is the fact being proved here.
  const permissive = createEngine(fixture.artifact, {
    input: seed,
    env: fixture.vector.env,
    ports,
  });
  permissive.setAccess({ accessVersion: 1, defaultAccess: 'read_write', rules: [] });
  const grantedForge = permissive.setValue({ fieldId: 'f_signature' }, HOST_SIGNATURE, 'user');

  const finalState = readState(fixture, engine, seed);
  const serialised = canonicalizeRestricted(finalState);
  const finalInput: EvaluationInput = {
    values: engine.values(),
    context: CONTEXT,
    overlay: AGENT_OVERLAY,
  };
  const exported = exportSubmission(fixture.artifact, finalInput, {
    ...fixture.vector.env,
    lookup: fixture.store,
  });
  const appliedOnce =
    writes.length === ANSWERS.length &&
    new Set(writes).size === writes.length &&
    iterations === ANSWERS.length;

  return {
    claims: [
      claim(
        'the agent converges on a ready form inside the field count',
        finalState.ready && iterations < fieldCount && violations.length === 0 && writes.length > 0,
      ),
      claim(
        'every write target was fillable and committed, and a user write to a masked field is refused',
        violations.length === 0 &&
          masked?.fillable === false &&
          maskedWrite.outcome === 'refused' &&
          maskedWrite.code === 'ACCESS_DENIED',
      ),
      claim(
        'the loop applies every answer exactly once and ends with no answer outstanding, so it terminates inside the answer count',
        appliedOnce && outstandingAnswers(finalState).length === 0,
      ),
      claim(
        'a user write to the declared signature is refused whatever the overlay grants, leaves the value unchanged, and the host system write is what commits',
        forged.outcome === 'refused' &&
          forged.code === 'ACCESS_DENIED' &&
          canonicalizeRestricted(beforeSignature) === canonicalizeRestricted(afterSignature) &&
          grantedForge.outcome === 'refused' &&
          grantedForge.code === 'ACCESS_DENIED' &&
          hostSigned.outcome === 'committed',
      ),
      claim(
        'the handoff set is exactly the checks the device could not finish',
        deferredRules(finalState).join(',') === 'r_gate_signoff,r_server_crosscheck' &&
          unfillableRequired(finalState).join(',') === 'f_signature',
      ),
      claim(
        'no withheld value appears in the state the agent reads',
        !serialised.includes('internal note the device may not read') &&
          finalState.fields.some(
            (entry) => entry.fieldId === 'f_reviewer_note' && entry.value.kind === 'withheld',
          ),
      ),
      claim(
        'the final state exports, carrying the values the signature binds',
        exported['f_pet_name'] === 'Tibbles' &&
          exported['f_visit_rating'] === 4 &&
          'f_signature' in exported,
      ),
      claim(
        'the form still reports the server cross-check as outstanding after it is ready',
        finalState.hasDeferredChecks && finalState.blockers.length === 0,
      ),
    ],
    iterations,
    handoff: {
      deferredRules: deferredRules(finalState),
      unfillableRequired: unfillableRequired(finalState),
    },
    ready: finalState.ready,
  };
}
