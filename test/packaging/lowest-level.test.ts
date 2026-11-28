import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  evaluate,
  parseRestrictedJson,
  readArtifact,
  sha256HexOfBytes,
  toEvaluationEnv,
  toEvaluationInput,
  utf8BytesOf,
} from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';
import { moduleEdges } from '../../tools/ts-ast.js';

/**
 * The lowest level works alone.
 *
 * A consumer that wants data types, wire validation and one evaluation — no compiler, no React,
 * no DOM — installs `@azx-pbc/axiom-runtime` and nothing else. This case is that consumer: it
 * reads a committed artifact, validates it with the runtime's own wire readers, evaluates the
 * committed record, and compares the sealed report to the pin the corpus recorded. Every import
 * is listed and checked, so a future edit that reaches for the compiler or a renderer fails here
 * rather than in a consumer's install.
 *
 * The door is `@azx-pbc/axiom-runtime` (the root). `./evaluate` is the evaluator alone and does
 * not export the wire readers, so a host that must validate a stored artifact cannot use it on its
 * own; `docs/architecture/layers.md` §6 records that gap and proposes the `./wire` door that would
 * narrow this import to the value level. Until then the root is the true lowest door, and this
 * test pins that fact by naming it.
 */

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIXTURE = 'spec/corpus/business-process/signup';

/** The exact package this level may import, and the only workspace package it may name. */
const LOWEST_DOOR = '@azx-pbc/axiom-runtime';

/** Every import specifier in this module's own source, read from its AST. */
function importSpecifiers(): readonly string[] {
  const source = readFileSync(fileURLToPath(import.meta.url), 'utf8');
  return moduleEdges(source).map((edge) => edge.specifier);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, at: string): string {
  if (typeof value !== 'string') throw new Error(`${at} must be a string`);
  return value;
}

function record(value: unknown, at: string): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) throw new Error(`${at} must be an object`);
  return value;
}

/** One committed fixture file, read by the restricted-JSON reader the wire contract publishes. */
function committedJson(file: string): unknown {
  return parseRestrictedJson(readFileSync(path.join(REPOSITORY_ROOT, FIXTURE, file), 'utf8'));
}

describe('the value-and-evaluation level, with no compiler and no React', () => {
  it('imports the runtime root and no other workspace package', () => {
    // The scan found the module's imports: an empty reader would make the assertion below pass on
    // an empty list only if the list were also empty, so the count is stated first.
    expect(importSpecifiers().length).toBeGreaterThanOrEqual(6);
    const workspace = importSpecifiers().filter((specifier) => specifier.startsWith('@azx-pbc/'));

    expect(workspace).toEqual([LOWEST_DOOR]);
    // Stated separately so the failure names the forbidden level rather than only a list diff.
    for (const forbidden of ['@azx-pbc/axiom-compiler', 'react', 'react-dom', 'react-native']) {
      expect(workspace, forbidden).not.toContain(forbidden);
    }

    // A comment that names an import is not one, and a double-quoted import still is.
    expect(
      moduleEdges(
        '// from \'@azx-pbc/axiom-compiler\'\nimport x from "@azx-pbc/axiom-runtime";\n',
      ).map((edge) => edge.specifier),
    ).toEqual(['@azx-pbc/axiom-runtime']);
  });

  it('validates the committed artifact against its receipt and its digest pin', () => {
    const artifactText = readFileSync(path.join(REPOSITORY_ROOT, FIXTURE, 'artifact.json'), 'utf8');
    const artifact: unknown = parseRestrictedJson(artifactText);
    const fixture = record(committedJson('fixture.json'), `${FIXTURE}/fixture.json`);

    // The digest is the pin a device stores: the bytes this test validated are the bytes the
    // corpus published, not a document that merely parses.
    expect(sha256HexOfBytes(utf8BytesOf(artifactText))).toBe(
      text(fixture['artifactSha256'], 'fixture.artifactSha256'),
    );

    const admission = readArtifact(artifact);
    expect(admission.ok).toBe(true);
    if (!admission.ok) return;
    expect(admission.artifact.schemaId).toBe('s_signup');
    expect(admission.artifact.exprVersion).toBe(1);
  });

  it('refuses an artifact this runtime cannot read, rather than evaluating it', () => {
    const admission = readArtifact({
      ...record(committedJson('artifact.json'), 'artifact'),
      exprVersion: 2,
    });

    expect(admission.ok).toBe(false);
    if (admission.ok) return;
    expect(admission.refusal.code).toBe('ENGINE_ERROR');
    expect(admission.refusal.path).toBe('$.exprVersion');
  });

  it('evaluates the committed record to the report hash the corpus pin records', () => {
    const artifact = readArtifact(committedJson('artifact.json'));
    expect(artifact.ok).toBe(true);
    if (!artifact.ok) return;

    const vector = record(committedJson('vector.json'), `${FIXTURE}/vector.json`);
    const expected = record(vector['expectedReport'], 'vector.expectedReport');
    // The wire reader is the validation: an undeclared member, a value outside its primitive or
    // an access pair the runtime refuses throws here, before `evaluate` runs.
    const input = toEvaluationInput(vector['input']);
    const env = toEvaluationEnv(vector['env']);

    const report = evaluate(artifact.artifact, input, env);

    expect(report.schemaId).toBe(text(expected['schemaId'], 'expectedReport.schemaId'));
    expect(report.status).toBe(text(expected['status'], 'expectedReport.status'));
    expect(report.reportHash).toBe(text(expected['reportHash'], 'expectedReport.reportHash'));
  });

  it('refuses a record with a member the wire contract does not state', () => {
    const vector = record(committedJson('vector.json'), `${FIXTURE}/vector.json`);
    const input = record(vector['input'], 'vector.input');

    expect(() => toEvaluationInput({ ...input, authority: { values: {} } })).toThrow(
      /undeclared member "authority"/u,
    );
  });
});
