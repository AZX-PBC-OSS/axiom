import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluate, readArtifact } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The stateless door narrows its input, not only its types.
 *
 * A JavaScript caller can hand `evaluate` the HTTP body it received. An input whose `values`
 * member is missing or not a record would otherwise be read as an empty record and decided
 * `PASS` — a wrong answer that looks like a good one. The door therefore re-reads its input with
 * the same boundary reader the submission door uses.
 *
 * The calls below go through `Reflect.apply` so an untyped argument needs no cast: this is the
 * JavaScript caller the narrowing exists for.
 */
const artifactPath = path.resolve(
  import.meta.dirname,
  '../../../../spec/corpus/business-process/signup/artifact.json',
);

function compiledFixture(): CompiledSchema {
  const raw: unknown = JSON.parse(readFileSync(artifactPath, 'utf8'));
  const admission = readArtifact(raw);
  if (!admission.ok) throw new Error(`the fixture was refused: ${admission.refusal.detail}`);
  return admission.artifact;
}

function untypedEvaluate(artifact: CompiledSchema, input: unknown): unknown {
  return Reflect.apply(evaluate, undefined, [artifact, input]);
}

describe('evaluate refuses an input that is not an evaluation input', () => {
  const artifact = compiledFixture();

  it('refuses the request body passed as text', () => {
    expect(() => untypedEvaluate(artifact, '{"values":{}}')).toThrow(/evaluation input/u);
  });

  it('refuses a values member that is not a record', () => {
    expect(() => untypedEvaluate(artifact, { values: [] })).toThrow(/values/u);
    expect(() => untypedEvaluate(artifact, { values: null })).toThrow(/values/u);
  });

  it('refuses an input that states no values at all', () => {
    expect(() => untypedEvaluate(artifact, {})).toThrow(/values/u);
  });

  it('accepts a real input and decides it', () => {
    const report = untypedEvaluate(artifact, { values: {} });
    expect(report).toMatchObject({ schemaId: 's_signup' });
  });
});
