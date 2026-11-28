import { describe, expect, it } from 'vitest';
import { createEngine, evaluateSubmission } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * A refused decimal never repeats the text that was submitted.
 *
 * A refusal is data a backend may relay: `evaluateSubmission` returns `{ code, path, detail }` and
 * a host commonly logs it or answers 400 with it. The path names the seat the value was read from,
 * so quoting the text adds nothing an operator can act on — and for a field the artifact hides, it
 * hands the value to whoever reads the log. `asDecimalString` is the authoring constructor and
 * repeats the text because its caller typed it; every untrusted read in the wire reader uses
 * `asWireDecimalString`, which states the cause alone.
 *
 * Both reads are pinned: a field's own value and the decimals inside a `media_ref`'s `geo`, plus
 * the engine's record boundary, which reads through the same declaration walk.
 */

const MARKER = 'MARKER-hidden-decimal-4f7a';

const SCHEMA: CompiledSchema = {
  schemaId: 'decimal_no_echo',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_secret', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_media', primitive: 'media_ref' },
  ],
};

/** A `media_ref` whose every member but the planted decimal is valid. */
const MEDIA: Readonly<Record<string, unknown>> = {
  id: 'm_one',
  sha256: 'a'.repeat(64),
  mime: 'image/png',
  byteSize: 1,
  tags: [],
  status: 'APPROVED',
  geo: { lat: MARKER, lon: '1', accuracyM: '1' },
};

function submissionRefusal(body: unknown): {
  readonly code: string;
  readonly path: string;
  readonly detail: string;
} {
  const outcome = evaluateSubmission(SCHEMA, body);
  if (outcome.outcome === 'evaluated') throw new Error('expected a refusal, got a report');
  return outcome.refusal;
}

/** The value a call threw, so a test can assert on a refusal without a cast at the call site. */
function thrownBy(read: () => unknown): unknown {
  try {
    read();
  } catch (error) {
    return error;
  }
  throw new Error('the call admitted a value it must refuse');
}

describe('a refused decimal never echoes the submitted text', () => {
  it('refuses a submitted field at its path with the cause and no value', () => {
    const refusal = submissionRefusal({ values: { f_secret: MARKER } });
    expect(refusal).toEqual({
      code: 'ENGINE_ERROR',
      path: '$.values.f_secret',
      detail: 'not canonical decimal text',
    });
    expect(JSON.stringify(refusal)).not.toContain(MARKER);
  });

  it('refuses a decimal inside a media_ref at the geo member it broke', () => {
    const refusal = submissionRefusal({ values: { f_media: MEDIA } });
    expect(refusal).toEqual({
      code: 'ENGINE_ERROR',
      path: '$.values.f_media.geo.lat',
      detail: 'not canonical decimal text',
    });
    expect(JSON.stringify(refusal)).not.toContain(MARKER);
  });

  it('refuses the same value when the engine opens a session over it', () => {
    // `validateRecord` reads every declared field through the same declaration walk, so the
    // engine's open states the cause without the value, exactly as the submission door does.
    const thrown = thrownBy(() =>
      createEngine(SCHEMA, { input: { values: { f_secret: MARKER } } }),
    );
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown instanceof Error ? thrown.message : '').toBe(
      'not canonical decimal text at $.values.f_secret',
    );
    expect(
      JSON.stringify(thrown instanceof Error ? { message: thrown.message } : {}),
    ).not.toContain(MARKER);
  });

  it('refuses a hydrate with a tagged outcome that carries no value', () => {
    const engine = createEngine(SCHEMA, { input: { values: {} } });
    const outcome = engine.hydrate({ f_secret: MARKER });
    expect(outcome).toEqual({
      outcome: 'refused',
      code: 'INVALID_VALUE',
      path: '$.values.f_secret',
    });
    expect(JSON.stringify(outcome)).not.toContain(MARKER);
  });
});
