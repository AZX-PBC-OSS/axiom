import { readFileSync } from 'node:fs';
import path from 'node:path';
import { compile, compileDatasetInstallation } from '@azx-pbc/axiom-compiler';
import {
  artifactBehaviour,
  canonicalHash,
  canonicalizeRestricted,
  evaluate,
  parseRestrictedJson,
  readArtifact,
  toEvaluationEnv,
  toEvaluationInput,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { readSealedReport } from '@azx-pbc/axiom-runtime/cache';
import type { EvaluationEnv, EvaluationInput } from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';

/**
 * What a v1 host stored is still readable by this build.
 *
 * The retention tests so far prove the artifact evaluates. A host's seven-year record is more
 * than the artifact: it is the report the decision produced, the dataset bytes the pin names,
 * and the digests that tie them together. Each of those crosses a boundary with a version on it,
 * so each is checked here on the frozen retained v1 fixture rather than a synthetic value.
 *
 * The cases also name the shapes a v2 could move. The report body is version-pinned
 * (`readSealedReport` refuses a non-v1 report today), the artifact is closed, and the dataset pin
 * is the table's canonical SHA-256. A future version that changes any of them must change the
 * version test and retain this reader; the tests are what make that a decision rather than an
 * oversight.
 */

const repoRoot = path.resolve(import.meta.dirname, '../..');
const RETAINED = path.join(repoRoot, 'spec/release/retained/v1');

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readText(name: string): string {
  return readFileSync(path.join(RETAINED, name), 'utf8');
}

function readJson(name: string): unknown {
  return parseRestrictedJson(readText(name));
}

function manifest(): Readonly<Record<string, unknown>> {
  const parsed = readJson('manifest.json');
  if (!isRecord(parsed)) throw new Error('manifest.json is not an object');
  return parsed;
}

function sealedReport(): Readonly<Record<string, unknown>> {
  const parsed = readJson('expected-report.json');
  if (!isRecord(parsed)) throw new Error('expected-report.json is not an object');
  return parsed;
}

function record(): { readonly input: EvaluationInput; readonly env: EvaluationEnv } {
  const parsed = readJson('record.json');
  if (!isRecord(parsed) || !isRecord(parsed['input']) || !isRecord(parsed['env'])) {
    throw new Error('record.json is not { input, env }');
  }
  return { input: toEvaluationInput(parsed['input']), env: toEvaluationEnv(parsed['env']) };
}

function datasets() {
  const installation = compileDatasetInstallation([
    { format: 'json', text: readText('dataset.json') },
  ]);
  if (!installation.ok) throw new Error('the retained dataset no longer compiles');
  return installation.datasets;
}

describe('a report sealed by v1 is still readable', () => {
  it('reads the retained report body and reproduces its seal', () => {
    const admission = readSealedReport(sealedReport());
    expect(admission.ok).toBe(true);
    if (!admission.ok) return;
    expect(admission.report.exprVersion).toBe(1);
    expect(admission.report.reportHash).toBe(manifest()['reportHash']);
    expect(canonicalizeRestricted(admission.report)).toBe(canonicalizeRestricted(sealedReport()));
  });

  it('refuses a report body whose bytes no longer hash to the seal it carries', () => {
    const tampered = { ...sealedReport(), status: 'FAIL' };
    const admission = readSealedReport(tampered);
    expect(admission.ok).toBe(false);
    if (admission.ok) return;
    expect(admission.refusal.path).toBe('$.reportHash');
    expect(admission.refusal.detail).toContain('does not hash to its seal');
  });

  it('refuses a report stating a language version this reader does not implement', () => {
    // The seal is computed over the body, so a body edited to claim v2 and resealed would still be
    // refused by the version check before the hash is trusted.
    const body = { ...sealedReport(), exprVersion: 2 };
    const resealed = { ...body, reportHash: canonicalHash(body) };
    const admission = readSealedReport(resealed);
    expect(admission.ok).toBe(false);
    if (admission.ok) return;
    expect(admission.refusal.path).toBe('$.exprVersion');
    expect(admission.refusal.detail).toContain('not Expr v1');
  });
});

describe('the retained v1 inputs still compile and evaluate to the sealed answer', () => {
  it('recompiles schema.json to the same behaviour identity and the same report', () => {
    const installation = compileDatasetInstallation([
      { format: 'json', text: readText('dataset.json') },
    ]);
    if (!installation.ok) throw new Error('the retained dataset no longer compiles');
    const declaration = installation.datasets[0]?.declaration;
    if (declaration === undefined)
      throw new Error('the retained dataset compiled to no declaration');

    const compiled = compile(readText('schema.json'), { datasets: [declaration] });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;

    // The behaviour identity is the part of the artifact a report pins. A compiler change that
    // moved it would mean the same v1 document now compiles to different behaviour.
    expect(artifactBehaviour(compiled.schema).behaviorHash).toBe(manifest()['behaviorHash']);

    const sealed = record();
    const report = evaluate(compiled.schema, sealed.input, {
      ...sealed.env,
      lookup: new MemoryLookupStore(datasets().map((dataset) => dataset.document)),
    });
    // `{ ...report }` is the enumerable report the seal binds; the derived readiness view is a
    // non-enumerable member the canonical profile does not carry (and refuses to read).
    expect(canonicalizeRestricted({ ...report })).toBe(canonicalizeRestricted(sealedReport()));
  });

  it('keeps the dataset pin bound to the table bytes the host must keep', () => {
    const admission = readArtifact(readJson('artifact.json'));
    if (!admission.ok) throw new Error(admission.refusal.detail);
    const pin = admission.artifact.datasets?.[0];
    expect(pin).toMatchObject({ tableId: 't_rate', tableVersion: 1 });
    if (pin === undefined) throw new Error('the retained artifact pins no dataset');
    const table = datasets()[0];
    if (table === undefined) throw new Error('the retained dataset compiled to no table');
    // The pin is the canonical SHA-256 of the table document the declaration compiled.
    expect(pin.sha256).toBe(canonicalHash(table.document));
  });
});
