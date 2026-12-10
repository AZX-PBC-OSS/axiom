/**
 * The business-process fixtures: one directory per authored document, each a complete set.
 *
 * Every consumer of the corpus resolves a fixture by the same files — the authored `schema.json`,
 * the compiled `artifact.json`, the private `fixture.json` pins and the `vector.json` whose report
 * the artifact answers — and `dataset.json` exactly when the pin declares a compiled dataset. A
 * directory missing one of them, or carrying a dataset no pin declares, would fail in whichever
 * consumer walked it first, so the whole set is stated here once rather than discovered separately
 * by the oracle, the device bundle and each example harness.
 *
 * The directory name is part of the proof as well: a fixture is named for the shape it
 * demonstrates, never for a customer's work, because the corpus is the format's capability set
 * rather than one consumer's process catalogue.
 */
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { isRecord, parseRestrictedJson } from '@azx-pbc/axiom-runtime';

/** The directory the authored form fixtures live in, relative to the repository root. */
export const BUSINESS_PROCESS_DIRECTORY = 'spec/corpus/business-process';

/** The pin that states the digests of a fixture's files and the datasets it compiled. */
const PIN_FILE = 'fixture.json';

/** The files every fixture directory carries. */
const FIXTURE_FILES = ['schema.json', 'artifact.json', PIN_FILE, 'vector.json'] as const;

/** The compiled dataset sources a fixture carries exactly when its pin declares one. */
const DATASET_FILE = 'dataset.json';

/** A shape name: a lower-case kebab phrase, never a sentence a consumer would recognise. */
const SHAPE_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/u;

/**
 * How many compiled datasets a fixture's pin declares, or `undefined` when it states none.
 *
 * A missing pin is already refused by the required-file walk, so this reports only a pin that is
 * present and says nothing usable.
 */
async function declaredDatasetCount(
  file: string,
  where: string,
  problems: string[],
): Promise<number | undefined> {
  if (!existsSync(file)) return undefined;
  let parsed: unknown;
  try {
    parsed = parseRestrictedJson(await readFile(file, 'utf8'));
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    problems.push(`${where}/${PIN_FILE}: not restricted JSON (${cause})`);
    return undefined;
  }
  if (!isRecord(parsed) || !Array.isArray(parsed['datasets'])) {
    problems.push(`${where}/${PIN_FILE}: expected a \`datasets\` list`);
    return undefined;
  }
  return parsed['datasets'].length;
}

/**
 * Every way a fixture directory is incomplete: a missing file, a dataset that does not match its
 * pin, or a name that describes a consumer rather than a shape.
 */
export async function fixtureStructureProblems(root: string): Promise<readonly string[]> {
  const directory = path.join(root, BUSINESS_PROCESS_DIRECTORY);
  const problems: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const fixture = path.join(directory, entry.name);
    const where = `${BUSINESS_PROCESS_DIRECTORY}/${entry.name}`;
    if (!SHAPE_NAME.test(entry.name)) {
      problems.push(`${where}: the directory name is not a lower-case kebab phrase`);
    }
    for (const file of FIXTURE_FILES) {
      if (!existsSync(path.join(fixture, file))) problems.push(`${where}: missing ${file}`);
    }
    const datasets = await declaredDatasetCount(path.join(fixture, PIN_FILE), where, problems);
    if (datasets === undefined) continue;
    const carriesDataset = existsSync(path.join(fixture, DATASET_FILE));
    if (datasets > 0 && !carriesDataset) {
      problems.push(
        `${where}: ${PIN_FILE} declares datasets but the directory carries no ${DATASET_FILE}`,
      );
    } else if (datasets === 0 && carriesDataset) {
      problems.push(
        `${where}: the directory carries ${DATASET_FILE} but ${PIN_FILE} declares no datasets`,
      );
    }
  }
  return problems;
}
