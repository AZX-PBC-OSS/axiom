/**
 * The stateful session's door: `createEngine` and the names a host branches on.
 *
 * A facade and nothing else. The session's implementation is `./create-engine.ts`, its contract
 * types are `./types.ts`, and the modules beside them decompose the candidate key, the candidate
 * store and the derived-fact caches so no part of the engine reaches this file back, not even by
 * type. Every name below is also stated on `@azx-pbc/axiom-runtime` itself, and the root and
 * narrow doors are read as a closed set by `test/runtime-entry-split.test.ts`.
 */

export { createEngine } from './create-engine.js';
export { SESSION_REFUSAL_CODES, SESSION_REFUSAL_REPAIRS, sessionRefusalRepair } from './ops.js';
export { SessionRefusedError } from './session.js';

export type {
  CandidateOutcome,
  Engine,
  EngineCandidate,
  EngineConfig,
  EngineOutcome,
  ProposedCandidate,
} from './types.js';
export type { EngineFieldState } from './snapshot.js';
export type { EngineFieldDeps, EngineFieldExplanation, LastPass } from './trace.js';
export type {
  EngineOperation,
  SessionRefusal,
  SessionRefusalCode,
  StructuralWrite,
} from './ops.js';
export type { CandidateDelta, ChangedComputation, PendingCheck } from './delta.js';
export type { EnginePatch } from './patches.js';
export type { IdFactory, EvaluationObserver, EnginePorts } from './ports.js';
