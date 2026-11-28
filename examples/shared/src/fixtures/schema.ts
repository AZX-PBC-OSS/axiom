import {
  readArtifact as admitArtifact,
  toEvaluationEnv,
  toEvaluationInput,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  LookupTableDocument,
} from '@azx-pbc/axiom-runtime';

/**
 * The boundary between a compiled fixture's committed files and this application.
 *
 * Every document below arrives through a module loader that only promises JSON, so each one is
 * narrowed before anything reads it: the hash pin, the artifact, the vector's input and
 * environment, and the table documents. The artifact itself is *not* treated as trusted here —
 * the readiness gate verifies its digest before a session is opened over it — so this module
 * answers "is the shape what the runtime reads" and leaves "is it the artifact we were promised"
 * to `readiness.ts`.
 */

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown, at: string): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) throw new Error(`${at} must be a JSON object`);
  return value;
}

function text(value: unknown, at: string): string {
  if (typeof value !== 'string') throw new Error(`${at} must be a string`);
  return value;
}

/**
 * The artifact, admitted through the runtime's own door.
 *
 * The application does not re-derive the shape. `readArtifact` is the one place a stored document
 * becomes a `CompiledSchema` without a cast, and its refusal carries the path a reader needs. This
 * wrapper only turns that tagged outcome into this module's throwing contract, so a host that
 * copies the example cannot end up with the cast the library exists to remove.
 */
export function readArtifact(value: unknown, at: string): CompiledSchema {
  const admission = admitArtifact(value);
  if (!admission.ok) {
    throw new Error(`${at} ${admission.refusal.path}: ${admission.refusal.detail}`);
  }
  return admission.artifact;
}

/** The one digest this device is told to expect for the artifact. */
export function readArtifactPin(value: unknown, at: string): string {
  return text(record(value, at)['artifactCanonicalSha256'], `${at} $.artifactCanonicalSha256`);
}

/**
 * The digest this device is told to expect for a fixture's retained successor.
 *
 * The successor's identity is a fact the pin owns, exactly as the primary artifact's is: a host
 * that restated it as a literal could drift from the bytes it ships, and a drifted pin makes
 * `admitOfflineArtifact` refuse the retained version, so the page silently offers no version at
 * all. Reading it here keeps one source for the digest.
 */
export function readSuccessorPin(value: unknown, at: string): string {
  const successor = record(record(value, at)['successor'], `${at} $.successor`);
  return text(successor['artifactCanonicalSha256'], `${at} $.successor.artifactCanonicalSha256`);
}

/** The starting record and the environment a fixture's vector commits to. */
export interface VectorDocument {
  readonly input: EvaluationInput;
  readonly env: EvaluationEnv;
  readonly expectedReport: Readonly<Record<string, unknown>>;
}

/** One vector's input and environment, read through the runtime's own boundary readers. */
export function readVector(value: unknown, at: string): VectorDocument {
  const source = record(value, at);
  return {
    input: toEvaluationInput(source['input']),
    env: toEvaluationEnv(source['env']),
    expectedReport: record(source['expectedReport'], `${at} $.expectedReport`),
  };
}

/** One table document, as the store installs it. */
function readTable(value: unknown, at: string): LookupTableDocument {
  const source = record(value, at);
  if (typeof source['tableId'] !== 'string') throw new Error(`${at} declares no tableId`);
  if (typeof source['tableVersion'] !== 'number') throw new Error(`${at} declares no version`);
  return value as LookupTableDocument;
}

/** The tables a device holds, from the command line's `dataset.json` envelope. */
export function readTables(value: unknown, at: string): readonly LookupTableDocument[] {
  if (value === undefined) return [];
  const source = record(value, at);
  const tables = source['tables'];
  if (!Array.isArray(tables)) throw new Error(`${at} declares no tables`);
  return tables.map((table, index) => readTable(table, `${at} $.tables[${String(index)}]`));
}
