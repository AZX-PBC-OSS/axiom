/**
 * The fixtures' committed vectors: one record and the report it produces.
 *
 * A vector is *authored* and then *answered*: the record, its context and the environment are an
 * author's statement about what the form is being asked, and the expected report is what the
 * compiled artifact answers for exactly that request. This module writes the second half and
 * checks it, so an author edits the request and regenerates the answer instead of transcribing a
 * report by hand.
 *
 * The provenance is stated where the corpus records it: these four vectors are recorded as `hand`
 * derivations — the report body and its digest, replayed by `spec/corpus/tools/compute_golden_hash.py`
 * — because a report that resolves a host table or a row-scoped rule is outside what the
 * independent oracle models. Re-running this tool after a fixture change is what keeps the
 * digest and the body in step; the corpus oracle is what refuses a body that is not canonical.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { evaluate, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import { isEntryPoint } from './entry-point.js';
import { FIXTURE_NAMES, fixtureDirectory } from './fixtures.js';
import type { FixtureDirectoryResolver, FixtureName } from './fixtures.js';
import { loadFixture } from './artifacts.js';

/** One vector file's authored request, before its report is answered. */
interface AuthoredVector {
  readonly vectorId: string;
  readonly description: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly env: Readonly<Record<string, unknown>>;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Where one fixture's vector file lives. */
function vectorPath(name: FixtureName, directoryOf: FixtureDirectoryResolver): string {
  return path.join(directoryOf(name), 'vector.json');
}

/**
 * The vector file one fixture should hold: its authored request, and the report the compiled
 * artifact answers for it.
 */
export async function producedVector(
  name: FixtureName,
  directoryOf: FixtureDirectoryResolver = fixtureDirectory,
): Promise<string> {
  const fixture = await loadFixture(name, directoryOf);
  const authored = parseRestrictedJson(await readFile(vectorPath(name, directoryOf), 'utf8'));
  if (!isRecord(authored) || !isRecord(authored['input']) || !isRecord(authored['env'])) {
    throw new Error(`${name}/vector.json must state an \`input\` and an \`env\` object`);
  }
  const request: AuthoredVector = {
    vectorId: String(authored['vectorId']),
    description: String(authored['description']),
    input: authored['input'],
    env: authored['env'],
  };
  const report = evaluate(fixture.artifact, fixture.vector.input, {
    ...fixture.vector.env,
    lookup: fixture.store,
  });
  const vector = {
    vectorId: request.vectorId,
    description: request.description,
    schema: 'artifact.json',
    input: request.input,
    env: request.env,
    // The report's own member order, which is the order the report contract declares: the
    // corpus shape check compares the committed member sequence against it.
    expectedReport: report as unknown,
  };
  return `${JSON.stringify(vector, null, 2)}\n`;
}

/** Every fixture's vector as it should be, in the order the corpus lists them. */
export async function producedVectors(
  directoryOf: FixtureDirectoryResolver = fixtureDirectory,
): Promise<ReadonlyMap<FixtureName, string>> {
  const produced = new Map<FixtureName, string>();
  for (const name of FIXTURE_NAMES) produced.set(name, await producedVector(name, directoryOf));
  return produced;
}

/** The fixtures whose committed vector is not the one the artifact answers, with the reason. */
export async function checkVectors(
  directoryOf: FixtureDirectoryResolver = fixtureDirectory,
): Promise<readonly string[]> {
  const problems: string[] = [];
  for (const [name, produced] of await producedVectors(directoryOf)) {
    const committed = await readFile(vectorPath(name, directoryOf), 'utf8');
    if (committed !== produced) {
      problems.push(
        `${name}/vector.json is not the report the artifact answers; run \`pnpm --dir examples/engine-node run vectors -- --write\``,
      );
    }
  }
  return problems;
}

/** Rewrites every vector from its authored request, and its report from the artifact. */
export async function writeVectors(
  directoryOf: FixtureDirectoryResolver = fixtureDirectory,
): Promise<void> {
  for (const [name, produced] of await producedVectors(directoryOf)) {
    await writeFile(vectorPath(name, directoryOf), produced, 'utf8');
  }
}

async function main(): Promise<void> {
  const write = process.argv.includes('--write');
  if (write) {
    await writeVectors();
    process.stdout.write(`vectors: wrote ${String(FIXTURE_NAMES.length)} reports\n`);
    return;
  }
  const problems = await checkVectors();
  if (problems.length === 0) {
    process.stdout.write(
      `vectors: ${String(FIXTURE_NAMES.length)} committed reports are current\n`,
    );
    return;
  }
  process.stderr.write(`${problems.map((problem) => `${problem}\n`).join('')}`);
  process.exitCode = 1;
}

if (isEntryPoint(import.meta.url)) {
  await main();
}
