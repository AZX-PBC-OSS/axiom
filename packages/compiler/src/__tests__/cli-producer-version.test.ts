import { afterEach, describe, expect, it } from 'vitest';
import { AXIOM_VERSION } from '@azx-pbc/axiom-runtime';
import { removeScratchDirs, runAxiom, scratchDocument } from './cli-harness.js';

/**
 * The command line's producer stamp: the two arms a caller can select.
 *
 * The artifact `axiom-cli compile` writes is stamped with the release the compiler was built as
 * unless the invocation says `--producer-version none`. The opt-out exists for bytes that measure
 * behaviour rather than release identity, which is what the committed corpus fixtures are; the
 * explicit value exists for a coordinated release whose artifact producer differs from the
 * compiler package. `axiom-cli test` and the other commands compile too, but only `compile`
 * writes bytes another gate compares.
 */

const DOCUMENT = {
  schemaId: 'producer_stamp_cli',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text' }],
};

afterEach(removeScratchDirs);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function compileThroughCli(
  extra: readonly string[],
): Promise<Readonly<Record<string, unknown>>> {
  const schema = await scratchDocument('stamp.schema.json', DOCUMENT);
  const run = runAxiom(['compile', schema, ...extra]);
  expect(run.status, run.stderr).toBe(0);
  const artifact: unknown = JSON.parse(run.stdout);
  if (!isRecord(artifact)) throw new Error('the command line wrote no artifact object');
  return artifact;
}

describe('axiom-cli compile producer stamp', () => {
  it('stamps the release the compiler was built as when the option is absent', async () => {
    const artifact = await compileThroughCli([]);
    expect(artifact['producerVersion']).toBe(AXIOM_VERSION);
  });

  it('omits the member when the invocation opts out', async () => {
    const artifact = await compileThroughCli(['--producer-version', 'none']);
    expect(Object.hasOwn(artifact, 'producerVersion')).toBe(false);
  });

  it('stamps an explicit release the caller supplies', async () => {
    const artifact = await compileThroughCli(['--producer-version', '9.9.9']);
    expect(artifact['producerVersion']).toBe('9.9.9');
  });

  it('refuses text that is not a release version rather than writing it', async () => {
    const schema = await scratchDocument('bad-stamp.schema.json', DOCUMENT);
    const run = runAxiom(['compile', schema, '--producer-version', 'not-a-version']);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('producerVersion');
    expect(run.stderr).toContain('release version');
  });
});
