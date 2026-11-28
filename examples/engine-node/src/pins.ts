/**
 * What a fixture commits to about its own compiled files.
 *
 * Each fixture carries a `fixture.json` naming the dataset sources it was compiled from, the
 * digest of the artifact it published, and — where it publishes one — a later version of the
 * same document. The reader checks those commitments before evaluating; the regenerator uses the
 * same list to decide what to recompile, so a fixture cannot be regenerated from one set of
 * sources and read from another.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import type { FixtureDirectoryResolver, FixtureName } from './fixtures.js';
import { fixtureDirectory } from './fixtures.js';

/** One dataset source as the fixture declares it: a file, and the declaration a CSV needs. */
export interface FixtureDatasetSource {
  readonly file: string;
  readonly declaration?: string;
}

/** One later published artifact and the authored document it was compiled from. */
export interface FixtureSuccessorPin {
  readonly source: string;
  readonly artifact: string;
  readonly artifactSha256: string;
}

/** What one fixture commits to. */
export interface FixturePin {
  readonly name: FixtureName;
  /** The SHA-256 of `artifact.json`'s bytes, as `verifyArtifactHash` reads it. */
  readonly artifactSha256: string;
  /** The SHA-256 of the artifact's canonical restricted JSON, as an offline client admits it. */
  readonly artifactCanonicalSha256: string;
  /** The dataset sources, in the order the command line was given them. */
  readonly datasets: readonly FixtureDatasetSource[];
  /** A later published version of the same document, where the fixture retains one. */
  readonly successor?: FixtureSuccessorPin;
}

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

function list(value: unknown, at: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new Error(`${at} must be a list`);
  return value;
}

/** The declaration file a CSV source needs, refused when it names none for a CSV. */
function readDatasets(name: FixtureName, source: unknown): readonly FixtureDatasetSource[] {
  return list(source, `${name}/fixture.json $.datasets`).map((entry, index) => {
    const at = `${name}/fixture.json $.datasets[${String(index)}]`;
    const declared = record(entry, at);
    const file = text(declared['file'], `${at}.file`);
    const declaration = declared['declaration'];
    if (file.toLowerCase().endsWith('.csv') !== (declaration !== undefined)) {
      throw new Error(`${at}: a CSV source names a declaration, and only a CSV source does`);
    }
    return {
      file,
      ...(declaration === undefined ? {} : { declaration: text(declaration, `${at}.declaration`) }),
    };
  });
}

/** One fixture's pin, refused member by member so a broken pin names what to fix. */
export function readPin(name: FixtureName, source: unknown): FixturePin {
  const pin = record(source, `${name}/fixture.json`);
  if (pin['name'] !== name) throw new Error(`${name}/fixture.json names ${String(pin['name'])}`);
  const successor = pin['successor'];
  return {
    name,
    artifactSha256: text(pin['artifactSha256'], `${name} $.artifactSha256`),
    artifactCanonicalSha256: text(
      pin['artifactCanonicalSha256'],
      `${name} $.artifactCanonicalSha256`,
    ),
    datasets: readDatasets(name, pin['datasets']),
    ...(successor === undefined
      ? {}
      : {
          successor: (() => {
            const declared = record(successor, `${name} $.successor`);
            return {
              source: text(declared['source'], `${name} $.successor.source`),
              artifact: text(declared['artifact'], `${name} $.successor.artifact`),
              artifactSha256: text(
                declared['artifactSha256'],
                `${name} $.successor.artifactSha256`,
              ),
            };
          })(),
        }),
  };
}

/** One fixture's pin, read from its directory. */
export async function loadPin(
  name: FixtureName,
  directoryOf: FixtureDirectoryResolver = fixtureDirectory,
): Promise<FixturePin> {
  const file = path.join(directoryOf(name), 'fixture.json');
  const parsed = parseRestrictedJson(await readFile(file, 'utf8'));
  return readPin(name, parsed);
}
