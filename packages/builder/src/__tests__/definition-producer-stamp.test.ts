import { AXIOM_VERSION } from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';
import { defineDocument } from '@azx-pbc/axiom-builder';

/**
 * `defineDocument` is a typed door, not a separate compiler: it serialises the literal and hands
 * `compile()` the options unchanged, so the artifact it returns carries the producer stamp every
 * other caller of the default arm receives. The opt-out is forwarded the same way.
 */

const DOCUMENT = {
  schemaId: 's_definition_stamp',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text' }],
  layout: [],
  messages: {},
} as const;

describe('defineDocument producer stamp', () => {
  it('stamps the release the compiler was built as', () => {
    expect(defineDocument(DOCUMENT).producerVersion).toBe(AXIOM_VERSION);
  });

  it('forwards the explicit opt-out, so a definition can stay version-independent', () => {
    const artifact = defineDocument(DOCUMENT, { producerVersion: null });
    expect(Object.hasOwn(artifact, 'producerVersion')).toBe(false);
  });
});
