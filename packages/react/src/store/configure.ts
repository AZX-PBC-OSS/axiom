import { createEngine } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, Engine, IdFactory, WireValue } from '@azx-pbc/axiom-runtime';
import type { FieldRef } from '@azx-pbc/axiom-runtime';
import { evaluationInputOf } from './inputs.js';
import type { SessionInputs } from './inputs.js';

/**
 * Opens the one engine a session's resolved inputs describe.
 *
 * The engine is the only evaluation path: the React layer never evaluates the record itself,
 * so a control's state and the guard that judges its write cannot come from two answers. The
 * host's resolved inputs travel in the engine's input, which is where the access vocabulary,
 * the redaction list and the session's writes belong; the ports carry the row-id factory a
 * session with an assigned-row array needs, and nothing stands in for one the host did not
 * supply.
 *
 * A refused record raises the engine's own boundary error — `SessionRefusedError` for an
 * identity refusal, the runtime's `AxiomError` for a malformed value — before any state is
 * adopted, so a session is never left half-opened.
 */
export function openEngine(
  compiled: CompiledSchema,
  inputs: SessionInputs,
  values: Readonly<Record<string, WireValue>>,
  sessionWrites: readonly FieldRef[],
  idFactory: IdFactory | undefined,
  identity: Readonly<Record<string, readonly string[]>> | undefined,
): Engine {
  return createEngine(compiled, {
    input: evaluationInputOf(inputs, values, sessionWrites),
    env: inputs.env,
    ...(identity === undefined ? {} : { identity }),
    ports: {
      ...(idFactory === undefined ? {} : { idFactory }),
      ...(inputs.optionDomains === undefined ? {} : { optionDomains: inputs.optionDomains }),
    },
  });
}
