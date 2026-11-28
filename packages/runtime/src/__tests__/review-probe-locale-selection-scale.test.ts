import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readArtifact, resolveSchemaLocale } from '@azx-pbc/axiom-runtime';
import type { CompiledMessage } from '@azx-pbc/axiom-runtime';
import { formatCatalogueMessage } from '@azx-pbc/axiom-runtime/messages';
import type { LocaleCatalogue } from '@azx-pbc/axiom-runtime/messages';

/**
 * Rendering a message from a catalogue that declares no `locales` costs one walk of the catalogue
 * per render, not one walk per message.
 *
 * `locales` is optional "as the pair with `defaultLocale`, for a single-locale document", and the
 * committed corpus carries that state: the artifact below is a compiled document of this tree with
 * 62 messages and no `locales`. `resolveSchemaLocale` derives the set from the catalogue's own keys
 * in that state, and `formatCatalogueMessage` calls it once per message, so without memoization the
 * work per render is the product of the two counts.
 *
 * The measurement is an operation count, not a wall clock: each catalogue entry is a getter that
 * counts its own read, so the numbers below are independent of the runner. Rendering every message
 * once may read each entry a bounded number of times; it may not read the whole catalogue once per
 * message.
 */

const ARTIFACT_PATH = path.resolve(
  import.meta.dirname,
  '../../../../spec/corpus/business-process/home-inspection/artifact.json',
);

type MessageEntry = Readonly<Record<string, CompiledMessage | string>>;
type MessageCatalogue = Readonly<Record<string, MessageEntry>>;

interface CountedCatalogue {
  readonly messages: MessageCatalogue;
  readonly reads: () => number;
}

/** The catalogue's own entries, each counting the reads `Object.values`/`Object.keys` perform. */
function countingCatalogue(entries: MessageCatalogue): CountedCatalogue {
  let reads = 0;
  const messages: Record<string, MessageEntry> = {};
  for (const [key, value] of Object.entries(entries)) {
    Object.defineProperty(messages, key, {
      enumerable: true,
      get: (): MessageEntry => {
        reads += 1;
        return value;
      },
    });
  }
  return { messages, reads: () => reads };
}

const parsed: unknown = JSON.parse(readFileSync(ARTIFACT_PATH, 'utf8'));
const admitted = readArtifact(parsed);
if (!admitted.ok) {
  throw new Error(`home-inspection artifact failed admission: ${admitted.refusal.detail}`);
}
const artifact = admitted.artifact;
const catalogue: MessageCatalogue = artifact.messages ?? {};
const KEYS = Object.keys(catalogue);

describe('a catalogue that declares no locales', () => {
  it('is the state the committed corpus reaches', () => {
    expect(artifact.locales).toBeUndefined();
    expect(KEYS).toHaveLength(62);
  });

  it('reads the catalogue once per render, not once per message', () => {
    const counted = countingCatalogue(catalogue);
    const schema: LocaleCatalogue = { messages: counted.messages };
    for (const key of KEYS) formatCatalogueMessage(schema, key, 'en-GB');
    // One read per rendered message, plus a constant for the walk that derives the set.
    expect(counted.reads()).toBeLessThanOrEqual(KEYS.length + 2);
  });

  it('reads the catalogue once across repeated resolutions', () => {
    const counted = countingCatalogue(catalogue);
    const schema: LocaleCatalogue = { messages: counted.messages };
    const resolutions = [
      resolveSchemaLocale(schema, 'en-GB'),
      resolveSchemaLocale(schema, 'fr'),
      resolveSchemaLocale(schema, undefined),
    ];
    expect(resolutions.every((resolution) => resolution.ok)).toBe(true);
    expect(counted.reads()).toBeLessThanOrEqual(KEYS.length + 2);
  });
});
