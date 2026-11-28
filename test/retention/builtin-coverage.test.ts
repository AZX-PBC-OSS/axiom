import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  BUILTIN_OPERATORS,
  IMPLEMENTED_OPERATORS,
  parseRestrictedJson,
} from '@azx-pbc/axiom-runtime';
import { WALKING_SKELETON_BUILTINS, parseExampleExpression } from '@azx-pbc/axiom-runtime/docs';
import { describe, expect, it } from 'vitest';
import { parseExpectation } from '../../tools/extract-doc-examples.js';
import { executeCorpus } from '../../tools/doc-examples.js';
import type { CorpusVector } from '../../tools/doc-examples.js';

/**
 * Every built-in has evidence, and the evidence is sealed.
 *
 * The corpus seal holds a frozen answer per vector, but a built-in added with no vector would
 * still be "covered" by a green lock: there is nothing to compare. This suite closes that hole
 * from both ends:
 *
 * - every name in `BUILTIN_OPERATORS` appears in at least one committed corpus artifact whose
 *   report is sealed in `spec/release/expr-v1-answers.json`, so a new built-in without a sealed
 *   witness fails here;
 * - every built-in the value-only evaluator answers also has a documented example set, executed
 *   here against the declared result, including the undetermined case the docs gate requires.
 *
 * The evaluator-only names (`sum`, `lookup`, the gate folds) need an artifact, a table or a rule
 * set, so their evidence is the sealed corpus vector named below rather than a value-only
 * example. What is not yet proved is stated in the report: per-built-in edge domains are not
 * sealed one vector per shape.
 */

const repoRoot = path.resolve(import.meta.dirname, '../..');
const CORPUS = path.join(repoRoot, 'spec/corpus');

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readJson(file: string): unknown {
  return parseRestrictedJson(readFileSync(file, 'utf8'));
}

/** Every `call` op in a compiled artifact's expression trees, with the vector that carries it. */
function callOps(value: unknown, found: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) callOps(item, found);
    return;
  }
  if (!isRecord(value)) return;
  if (value['kind'] === 'call' && typeof value['op'] === 'string') found.add(value['op']);
  for (const member of Object.values(value)) callOps(member, found);
}

interface Witness {
  readonly vectorId: string;
  readonly ops: ReadonlySet<string>;
}

/** One row per corpus vector: its id, the ops its artifact declares, and whether it is sealed. */
function witnesses(sealed: ReadonlySet<string>): readonly Witness[] {
  const manifest = readJson(path.join(CORPUS, 'manifest.json'));
  if (!isRecord(manifest) || !Array.isArray(manifest['vectors'])) {
    throw new Error('the corpus manifest states no vectors');
  }
  return manifest['vectors'].flatMap((entry) => {
    if (!isRecord(entry) || typeof entry['path'] !== 'string') return [];
    const vectorFile = path.join(CORPUS, entry['path']);
    const vector = readJson(vectorFile);
    if (!isRecord(vector) || typeof vector['schema'] !== 'string') return [];
    const vectorId = vector['vectorId'];
    if (typeof vectorId !== 'string') return [];
    // A shipped vector whose answer is not sealed is the failure `expr-lock:check` reports; the
    // witness is only evidence when its answer is in the lock.
    if (!sealed.has(vectorId)) return [];
    const artifact = readJson(path.resolve(path.dirname(vectorFile), vector['schema']));
    const ops = new Set<string>();
    callOps(artifact, ops);
    return [{ vectorId, ops }];
  });
}

function sealedAnswerIds(): ReadonlySet<string> {
  const lock = readJson(path.join(repoRoot, 'spec/release/expr-v1-answers.json'));
  if (!isRecord(lock) || !isRecord(lock['answers'])) {
    throw new Error('expr-v1-answers.json states no answers');
  }
  return new Set(Object.keys(lock['answers']));
}

describe('the per-built-in evidence is sealed', () => {
  const sealed = sealedAnswerIds();
  const evidence = witnesses(sealed);

  it('names a sealed corpus vector for every built-in the language defines', () => {
    const covered = new Set(evidence.flatMap((witness) => [...witness.ops]));
    const missing = BUILTIN_OPERATORS.filter((name) => !covered.has(name));
    // A built-in with no sealed vector is the "we added a feature and proved nothing" state.
    expect(missing).toEqual([]);
  });

  it('executes every documented example of every value-only built-in to its declared result', () => {
    const vectors: CorpusVector[] = WALKING_SKELETON_BUILTINS.flatMap((builtin) =>
      builtin.examples.map((example, index) => ({
        id: `${builtin.name}/${String(index)}`,
        expr: example.expr,
        ast: parseExampleExpression(example.expr),
        expected: parseExpectation(example.expected),
        clauses: [],
      })),
    );
    expect(vectors.length).toBeGreaterThan(0);
    const failures = executeCorpus({
      corpusId: 'expr-builtin-conformance',
      description: 'Every documented example of every value-only built-in.',
      vectors,
    });
    expect(failures).toEqual([]);
  });

  it('documents an undetermined example for every value-only built-in', () => {
    for (const builtin of WALKING_SKELETON_BUILTINS) {
      expect(
        builtin.examples.some((example) => /UNKNOWN|DEFERRED/.test(example.expr)),
        builtin.name,
      ).toBe(true);
    }
    // The documented registry and the evaluator's own set are the same set, so an implemented
    // built-in cannot escape the example requirement above.
    expect(WALKING_SKELETON_BUILTINS.map((builtin) => builtin.name).sort()).toEqual(
      [...IMPLEMENTED_OPERATORS].sort(),
    );
  });
});
