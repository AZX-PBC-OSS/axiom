import { readFileSync } from 'node:fs';
import path from 'node:path';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  AXIOM_VERSION,
  artifactBehaviour,
  evaluate,
  parseRestrictedJson,
  readArtifact,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';

/**
 * Package skew: an artifact records its producer, and an older runtime refuses a newer artifact.
 *
 * `producerVersion` is the release that wrote the artifact's bytes. The four packages publish in
 * lockstep, so it is also the runtime the compiler shipped beside. A runtime whose own version is
 * older cannot know the members or semantics that release added, and silently reading the members
 * it recognises would answer a different question — so it refuses with both versions named.
 *
 * The frozen retained artifact and its manifest are the real artifact this check is exercised on.
 */

const repoRoot = path.resolve(import.meta.dirname, '../..');
const RETAINED = path.join(repoRoot, 'spec/release/retained/v1');

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function retainedArtifact(): Readonly<Record<string, unknown>> {
  const parsed = parseRestrictedJson(readFileSync(path.join(RETAINED, 'artifact.json'), 'utf8'));
  if (!isRecord(parsed)) throw new Error('the retained artifact is not an object');
  return parsed;
}

function frozenProducerVersion(): string {
  const manifest = parseRestrictedJson(readFileSync(path.join(RETAINED, 'manifest.json'), 'utf8'));
  if (!isRecord(manifest) || typeof manifest['producerVersion'] !== 'string') {
    throw new Error('the retained manifest states no producerVersion');
  }
  return manifest['producerVersion'];
}

/** The next major release, which is always newer than the version in this checkout. */
function nextMajor(version: string): string {
  const [major] = version.split('.');
  const numeric = Number(major);
  if (!Number.isSafeInteger(numeric) || numeric < 0) {
    throw new Error(`the runtime version ${version} is not a release version`);
  }
  return `${String(numeric + 1)}.0.0`;
}

function asArtifact(value: unknown): CompiledSchema {
  return value as CompiledSchema;
}

describe('the artifact producer stamp', () => {
  it('is present on the retained artifact and admits it at the runtime that produced it', () => {
    expect(frozenProducerVersion()).toBe('0.0.1');
    const admission = readArtifact(retainedArtifact());
    expect(admission.ok).toBe(true);
    if (!admission.ok) return;
    expect(admission.artifact.producerVersion).toBe(frozenProducerVersion());
  });

  it('refuses an artifact produced by a newer release, naming both versions', () => {
    const newer = nextMajor(AXIOM_VERSION);
    const artifact = { ...retainedArtifact(), producerVersion: newer };

    const admission = readArtifact(artifact);
    expect(admission.ok).toBe(false);
    if (admission.ok) return;
    expect(admission.refusal.code).toBe('ENGINE_ERROR');
    expect(admission.refusal.path).toBe('$.producerVersion');
    expect(admission.refusal.detail).toContain(newer);
    expect(admission.refusal.detail).toContain(AXIOM_VERSION);
    expect(admission.refusal.detail).toContain('newer');

    expect(() =>
      evaluate(asArtifact(artifact), {
        values: {
          f_category: 'standard',
          f_quantity: 3,
          f_rows: [{ f_row_label: 'alpha', f_row_value: 2 }],
        },
      }),
    ).toThrow(new RegExp(`${newer}.*${AXIOM_VERSION}`));
  });

  it('admits an artifact produced by this release and by an older one', () => {
    for (const producer of [AXIOM_VERSION, '0.0.0']) {
      const admission = readArtifact({ ...retainedArtifact(), producerVersion: producer });
      expect(admission.ok, producer).toBe(true);
    }
  });

  it('refuses a producer stamp that is not a release version', () => {
    const admission = readArtifact({ ...retainedArtifact(), producerVersion: '1.2' });
    expect(admission.ok).toBe(false);
    if (admission.ok) return;
    expect(admission.refusal.path).toBe('$.producerVersion');
    expect(admission.refusal.detail).toContain('1.2');
    expect(admission.refusal.detail).toContain('release version');
  });

  it('does not let the producer stamp move the behaviour identity', () => {
    // A patch release that changed no rule must not change what a report pins. The stamp is an
    // identity of the bytes, not a decision they make; it is excluded from `behaviorHash`.
    const retained = readArtifact(retainedArtifact());
    if (!retained.ok) throw new Error(retained.refusal.detail);
    const older = readArtifact({ ...retainedArtifact(), producerVersion: '0.0.0' });
    if (!older.ok) throw new Error(older.refusal.detail);
    expect(artifactBehaviour(older.artifact).behaviorHash).toBe(
      artifactBehaviour(retained.artifact).behaviorHash,
    );
  });
});

describe('the compiler writes the producer stamp it is asked for', () => {
  const DOCUMENT = JSON.stringify({
    schemaId: 'producer_stamp',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text' }],
  });

  it('stamps the release when the caller supplies it', () => {
    const result = compile(DOCUMENT, { producerVersion: AXIOM_VERSION });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.schema.producerVersion).toBe(AXIOM_VERSION);
    // The bytes the compiler emits are bytes this runtime admits.
    expect(readArtifact(result.schema).ok).toBe(true);
  });

  it('stamps the release it was built as when the caller supplies none', () => {
    const result = compile(DOCUMENT);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.schema.producerVersion).toBe(AXIOM_VERSION);
    // The default bytes are the ones this runtime admits, so no caller has to remember the stamp.
    expect(readArtifact(result.schema).ok).toBe(true);
  });

  it('leaves the member absent when the caller opts out, so fixture bytes stay reproducible', () => {
    const result = compile(DOCUMENT, { producerVersion: null });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.hasOwn(result.schema, 'producerVersion')).toBe(false);
  });

  it('refuses a malformed producer stamp rather than emitting an artifact runtimes reject', () => {
    const result = compile(DOCUMENT, { producerVersion: 'not-a-version' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('SCHEMA_INVALID');
    expect(result.diagnostics[0]?.detail).toContain('producerVersion');
  });
});
