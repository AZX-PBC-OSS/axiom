import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import {
  compile,
  compileDatasetInstallation,
  narrowCsvDatasetDeclaration,
} from '@azx-pbc/axiom-compiler';
import type { CompiledDatasetDeclaration, DatasetSource } from '@azx-pbc/axiom-compiler';
import { parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';

/**
 * A vector that keeps both an authored document and its compiled artifact must prove the two
 * agree. Without this check the committed "source" is documentation that can describe a
 * different form from the one every other test actually evaluates: the report would still be
 * pinned, the artifact would still be hashed, and the provenance chain would start one step
 * too late.
 *
 * A vector directory is checked when it holds `schema.json` and `artifact.json` side by side.
 * `walking-skeleton` keeps only a compiled artifact, so it is not a member of the set and its
 * name does not imply a source it does not have.
 */

const corpusRoot = path.resolve(import.meta.dirname, '../../spec/corpus');

interface AuthoredPair {
  readonly directory: string;
  readonly source: string;
  readonly artifact: string;
  /** The authored schema file, relative to the pair's directory. */
  readonly sourceName: string;
  /** The compiled artifact the vector evaluates, relative to the pair's directory. */
  readonly declaredSchema: string;
  /** The table declarations the document's expressions are checked against. */
  readonly datasets: readonly CompiledDatasetDeclaration[];
}

/**
 * The authored schema one compiled artifact is written from.
 *
 * A fixture may publish more than one document from one directory: `artifact.names.json` is
 * compiled from `schema.names.json`, and `artifact.v2.json` from `schema.v2.json`. The naming
 * rule is the contract, so a vector naming an artifact with no sibling source fails here rather
 * than dropping out of the gate.
 */
function sourceForArtifact(artifactName: string): string | undefined {
  if (artifactName === 'artifact.json') return 'schema.json';
  const match = /^artifact\.(.+)\.json$/u.exec(artifactName);
  return match === null ? undefined : `schema.${match[1] ?? ''}.json`;
}

/** Whether a read failed because the pair holds no such file, not because the file is broken. */
function isAbsentFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

/**
 * One file of an authored pair, or `undefined` when it is absent.
 *
 * Any other read failure is thrown: a permission error or a directory where a file belongs is a
 * corpus that cannot be checked, not a vector that was never authored.
 */
function readOptional(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if (isAbsentFile(error)) return undefined;
    throw error;
  }
}

/** The table declarations a fixture compiles its dataset sources into, if it declares any. */
function datasetDeclarations(directory: string): readonly CompiledDatasetDeclaration[] {
  let pin: unknown;
  try {
    pin = JSON.parse(readFileSync(path.join(directory, 'fixture.json'), 'utf8'));
  } catch (error) {
    // Only a pair that holds no fixture at all has no datasets. A `fixture.json` that is there
    // and does not parse is a broken pin, and answering it with no declarations would compile
    // the schema against nothing — reported as a schema or artifact drift, pointing a reader at
    // the wrong file.
    if (isAbsentFile(error)) return [];
    throw error;
  }
  if (typeof pin !== 'object' || pin === null || Array.isArray(pin)) return [];
  const declared = (pin as Readonly<Record<string, unknown>>)['datasets'];
  if (!Array.isArray(declared) || declared.length === 0) return [];
  const sources: DatasetSource[] = [];
  for (const entry of declared) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const source = entry as Readonly<Record<string, unknown>>;
    const file = source['file'];
    if (typeof file !== 'string') continue;
    const text = readFileSync(path.join(directory, file), 'utf8');
    const declaration = source['declaration'];
    if (typeof declaration !== 'string') {
      sources.push({ format: 'json', text });
      continue;
    }
    // The compiler's own boundary parser, so a declaration reaches the installation as the
    // type it declares rather than as an untyped parse of a committed file.
    const narrowed = narrowCsvDatasetDeclaration(
      parseRestrictedJson(readFileSync(path.join(directory, declaration), 'utf8')),
    );
    if (!narrowed.ok) {
      throw new Error(`${directory}/${declaration}: ${narrowed.path} ${narrowed.detail}`);
    }
    sources.push({ format: 'csv', text, declaration: narrowed.declaration });
  }
  const installation = compileDatasetInstallation(sources);
  if (!installation.ok) {
    throw new Error(
      `${directory}: its dataset sources do not compile: ${installation.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}`)
        .join(', ')}`,
    );
  }
  return installation.datasets.map((dataset) => dataset.declaration);
}

function authoredPairs(): readonly AuthoredPair[] {
  const pairs: AuthoredPair[] = [];
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(absolute);
        continue;
      }
      if (entry.name !== 'vector.json' && !entry.name.endsWith('.vector.json')) continue;
      const pairDirectory = path.dirname(absolute);
      // An artifact with no source is a compiled-only vector, which this gate does not cover
      // (`walking-skeleton` is one). A source with no artifact is not: it claims to author
      // something the vector cannot evaluate, so it fails rather than quietly leaving the set.
      if (readOptional(path.join(pairDirectory, 'schema.json')) === undefined) continue;
      const vector: unknown = JSON.parse(readFileSync(absolute, 'utf8'));
      const declaredSchema =
        typeof vector === 'object' && vector !== null && !Array.isArray(vector)
          ? (vector as Readonly<Record<string, unknown>>)['schema']
          : undefined;
      if (typeof declaredSchema !== 'string') {
        throw new Error(`${path.relative(corpusRoot, absolute)} states no \`schema\``);
      }
      const sourceName = sourceForArtifact(declaredSchema);
      if (sourceName === undefined) {
        throw new Error(
          `${path.relative(corpusRoot, absolute)} names ${declaredSchema}, which follows no authored artifact naming rule`,
        );
      }
      // A vector in an authored directory must evaluate an artifact that directory authors.
      // Following the sibling naming rule means `artifact.names.json` is checked against
      // `schema.names.json`, not silently evaluated as if it were `artifact.json`.
      const source = readOptional(path.join(pairDirectory, sourceName));
      const artifact = readOptional(path.join(pairDirectory, declaredSchema));
      if (source === undefined) {
        throw new Error(
          `${path.relative(corpusRoot, absolute)} names ${declaredSchema} but ${sourceName} does not exist; a vector that authors a source states the artifact it compiles to`,
        );
      }
      if (artifact === undefined) {
        throw new Error(
          `${path.relative(corpusRoot, pairDirectory)} holds ${sourceName} with no ${declaredSchema}; a vector that authors a source states the artifact it compiles to`,
        );
      }
      pairs.push({
        directory: path.relative(corpusRoot, pairDirectory),
        source,
        artifact,
        sourceName,
        declaredSchema,
        datasets: datasetDeclarations(pairDirectory),
      });
    }
  };
  visit(corpusRoot);
  return pairs;
}

describe('corpus provenance', () => {
  const pairs = authoredPairs();

  it('finds at least one vector with an authored source', () => {
    expect(pairs.length).toBeGreaterThan(0);
  });

  it.each(pairs.map((pair) => [pair.directory, pair] as const))(
    '%s evaluates an artifact its authored source compiles to',
    (_name, pair) => {
      // The byte-equality case below proves the sourced document compiles to the committed
      // artifact. It proves nothing about the file the vector evaluates, so a vector naming
      // anything else would report on an artifact no authored source accounts for.
      expect(pair.declaredSchema, `${pair.directory}/vector.json \`schema\``).toBeDefined();
      expect(pair.sourceName).toBe(sourceForArtifact(pair.declaredSchema));
    },
  );

  it.each(pairs.map((pair) => [pair.directory, pair] as const))(
    'recompiles %s to the committed artifact byte for byte',
    (_name, pair) => {
      // The fixture bytes are version-independent: a null stamp keeps a fresh compile equal to
      // the committed artifact across releases that change no rule.
      const options = {
        producerVersion: null,
        ...(pair.datasets.length === 0 ? {} : { datasets: pair.datasets }),
      };
      const result = compile(pair.source, options);
      if (!result.ok) {
        throw new Error(
          `${pair.directory}/${pair.sourceName} no longer compiles:\n${JSON.stringify(result.diagnostics, null, 2)}`,
        );
      }
      // The artifact is committed as the compiler writes it: two-space JSON with a final
      // newline. Byte equality is the proof that neither side was hand-edited.
      expect(`${JSON.stringify(result.schema, null, 2)}\n`).toBe(pair.artifact);
    },
  );
});
