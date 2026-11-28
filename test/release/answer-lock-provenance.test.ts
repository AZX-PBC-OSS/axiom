import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ANSWER_LOCK_PATH,
  answerLockProblems,
  answerProvenanceProblems,
} from '../../tools/expr-lock.js';

/**
 * The lock's other half: an answer must be able to come from the artifact its vector names.
 *
 * `pnpm expr-lock:check` compares the sealed report's bytes with the corpus. Bytes prove the two
 * agree; they cannot prove the answer was ever this artifact's. The v1 lock was first sealed from
 * the corpus fixtures as they stood, and five `workflow.*` answers recorded a rule set no
 * committed artifact declares — `r_landlord_name_required` where the artifact declares
 * `r_f_landlord_name_required`. That seal reproduced nothing, and only a rule-id comparison says
 * so. The cases below hold every committed answer to the rule set of the artifact registered for
 * its vector, and prove the refusal names the vector and the rule.
 */

const ROOT = path.resolve(import.meta.dirname, '../..');
const CORPUS = path.join(ROOT, 'spec/corpus');

interface VectorEntry {
  readonly vectorId: string;
  readonly path: string;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** The manifest's registered vectors, in the order it states them. */
function registeredVectors(): readonly VectorEntry[] {
  const manifest = readJson(path.join(CORPUS, 'manifest.json'));
  if (!isRecord(manifest) || !Array.isArray(manifest['vectors'])) {
    throw new Error('the corpus manifest states no vectors');
  }
  return manifest['vectors'].map((entry) => {
    if (!isRecord(entry) || typeof entry['vectorId'] !== 'string') {
      throw new Error('a manifest vector states no vectorId');
    }
    if (typeof entry['path'] !== 'string') {
      throw new Error(`${entry['vectorId']} states no path`);
    }
    return { vectorId: entry['vectorId'], path: entry['path'] };
  });
}

/**
 * The rule ids the artifact registered for a vector declares.
 *
 * A vector names its artifact in `schema`, relative to itself; the artifact beside it is what
 * `compile()` emitted and what the runtime evaluated to produce the answer.
 */
function declaredRuleIds(vectorPath: string): ReadonlySet<string> {
  const vectorFile = path.join(CORPUS, vectorPath);
  const vector = readJson(vectorFile);
  if (!isRecord(vector) || typeof vector['schema'] !== 'string') {
    throw new Error(`${vectorPath} names no artifact in \`schema\``);
  }
  const artifact = readJson(path.resolve(path.dirname(vectorFile), vector['schema']));
  if (!isRecord(artifact) || !Array.isArray(artifact['rules'])) {
    throw new Error(`${vectorPath} names an artifact that states no rules`);
  }
  const ids = new Set<string>();
  for (const rule of artifact['rules']) {
    if (isRecord(rule) && typeof rule['ruleId'] === 'string') ids.add(rule['ruleId']);
  }
  return ids;
}

/** The sealed answers, keyed by the vector id the lock names them by. */
function sealedAnswers(): ReadonlyMap<string, unknown> {
  const lock = readJson(path.join(ROOT, ANSWER_LOCK_PATH));
  if (!isRecord(lock) || !isRecord(lock['answers'])) {
    throw new Error(`${ANSWER_LOCK_PATH} states no answers`);
  }
  return new Map(Object.entries(lock['answers']));
}

describe('the v1 answer lock records answers its artifacts could produce', () => {
  const vectors = new Map(registeredVectors().map((entry) => [entry.vectorId, entry.path]));

  it('seals an answer for every vector it names, and the artifact declares its rules', () => {
    const sealed = sealedAnswers();
    const problems = [...sealed].flatMap(([vectorId, answer]) => {
      const relative = vectors.get(vectorId);
      if (relative === undefined) return [`${vectorId}: sealed but not registered in the manifest`];
      return answerProvenanceProblems(vectorId, answer, declaredRuleIds(relative));
    });
    // A single assertion over the whole lock keeps the failure a list of vectors and rules rather
    // than the first one the iteration met.
    expect(problems).toEqual([]);
  });

  it('keeps the sealed bytes equal to the corpus, so the rule check is the second opinion', async () => {
    expect(await answerLockProblems(ROOT)).toEqual([]);
    expect(vectors.size).toBeGreaterThanOrEqual(sealedAnswers().size);
  });
});
