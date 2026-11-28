import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { describeFormState, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type {
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  LookupTableDocument,
} from '@azx-pbc/axiom-runtime';

/**
 * The verdict may never contradict the facts it names.
 *
 * `[ENGINE-7.1.5]` states one fold a host gates on: `BLOCKED` means at least one thing this
 * device can see is decided against the record **and the blockers name it**; `UNDETERMINED`
 * means nothing decided is wrong but at least one block-severity check could not be decided,
 * and `undeterminedChecks` names every open question; `SUBMIT` means neither. A form that says
 * "blocked" and lists nothing leaves the user with no action, which is the failure this test
 * makes impossible.
 *
 * It walks every committed fixture rather than a synthetic document, so a wiring defect in one
 * example cannot hide behind a green case for another.
 */
const repoRoot = path.resolve(import.meta.dirname, '../..');
const corpusRoot = path.join(repoRoot, 'spec/corpus/business-process');

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readJson(file: string): unknown {
  return parseRestrictedJson(readFileSync(file, 'utf8'));
}

/** The fixture boundary: the artifact is the compiler's output, so this checks the shape read. */
function isCompiledSchema(value: unknown): value is CompiledSchema {
  return (
    isRecord(value) &&
    typeof value['schemaId'] === 'string' &&
    typeof value['schemaVersion'] === 'number' &&
    value['exprVersion'] === 1 &&
    Array.isArray(value['fields'])
  );
}

function isEvaluationInput(value: unknown): value is EvaluationInput {
  return isRecord(value) && isRecord(value['values']);
}

function isEvaluationEnv(value: unknown): value is EvaluationEnv {
  return isRecord(value);
}

function isLookupTable(value: unknown): value is LookupTableDocument {
  return isRecord(value) && typeof value['tableId'] === 'string';
}

/** The tables a fixture ships, when it ships a compiled dataset envelope. */
function tablesOf(directory: string): readonly LookupTableDocument[] {
  const file = path.join(directory, 'dataset.json');
  if (!existsSync(file)) return [];
  const value = readJson(file);
  const tables = isRecord(value) ? value['tables'] : undefined;
  return Array.isArray(tables) ? tables.filter(isLookupTable) : [];
}

interface Case {
  readonly name: string;
  readonly artifact: CompiledSchema;
  readonly input: EvaluationInput;
  readonly env: EvaluationEnv;
}

function cases(): readonly Case[] {
  return readdirSync(corpusRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .flatMap((name) => {
      const directory = path.join(corpusRoot, name);
      const artifactFile = path.join(directory, 'artifact.json');
      if (!existsSync(artifactFile)) return [];
      const artifact = readJson(artifactFile);
      if (!isCompiledSchema(artifact)) throw new Error(`${name}/artifact.json is not an artifact`);
      const tables = tablesOf(directory);
      return readdirSync(directory)
        .filter((file) => file === 'vector.json' || file.endsWith('.vector.json'))
        .sort()
        .flatMap((file): readonly Case[] => {
          const vector = readJson(path.join(directory, file));
          if (!isRecord(vector)) throw new Error(`${name}/${file} is not a vector`);
          const input = vector['input'];
          const env = vector['env'];
          if (!isEvaluationInput(input) || !isEvaluationEnv(env)) {
            throw new Error(`${name}/${file} states no input or environment`);
          }
          return [
            {
              name: `${name}/${file}`,
              artifact,
              input,
              env: tables.length === 0 ? env : { ...env, lookup: new MemoryLookupStore(tables) },
            },
          ];
        });
    });
}

describe('a readiness verdict never contradicts the facts it names', () => {
  const all = cases();

  it('finds the committed fixtures', () => {
    // A gate that silently walks nothing is worse than no gate.
    expect(all.length).toBeGreaterThan(10);
  });

  for (const testCase of all) {
    it(`${testCase.name} names what its verdict claims`, () => {
      const state = describeFormState(testCase.artifact, testCase.input, testCase.env);

      if (state.verdict === 'BLOCKED') {
        expect(
          state.blockers.length,
          `${testCase.name} is BLOCKED and names no blocker`,
        ).toBeGreaterThan(0);
      }
      if (state.verdict === 'UNDETERMINED') {
        expect(
          state.undeterminedChecks.length,
          `${testCase.name} is UNDETERMINED and names no open check`,
        ).toBeGreaterThan(0);
      }
      if (state.verdict === 'SUBMIT') {
        expect(state.blockers, `${testCase.name} is SUBMIT and states a blocker`).toEqual([]);
        expect(state.hasUndeterminedChecks, `${testCase.name} is SUBMIT with an open check`).toBe(
          false,
        );
      }
      expect(state.ready, `${testCase.name}: ready must be exactly the SUBMIT verdict`).toBe(
        state.verdict === 'SUBMIT',
      );
    });
  }
});
