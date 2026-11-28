import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  ARTIFACT_ONLY_MEMBERS,
  artifactOnlyMemberNames,
  compiledTargetOf,
  validateCompiledArtifact,
} from '../compile/artifact-members.js';
import { inspectSchemaDocument, validateCompiledDocument } from '../schema/validate.js';

const fixturesDir = path.resolve(
  import.meta.dirname,
  '..',
  '..',
  '..',
  '..',
  'spec',
  'metaschema',
  'fixtures',
);

/** The smallest composed artifact every check admits: one field and the tier it was built for. */
const COMPOSED: Record<string, unknown> = {
  schemaId: 's_emission',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
  target: 'client',
};

/** A diagnostic's code and path, which is what a caller branches on. */
function diagnosticsOf(artifact: unknown): readonly string[] {
  return validateCompiledArtifact(artifact).map((entry) => `${entry.code} ${entry.path}`);
}

/** Adds one root member to authored document text without disturbing the rest of the fixture. */
function withRootMember(source: string, member: string): string {
  const opening = source.indexOf('{');
  if (opening < 0) throw new Error('the fixture is not a JSON object');
  return `${source.slice(0, opening + 1)}\n  ${member}${source.slice(opening + 1)}`;
}

async function fixture(fixtureName: string): Promise<string> {
  return readFile(path.join(fixturesDir, fixtureName), 'utf8');
}

describe('the artifact-only contract', () => {
  it('owns the root members the closed document contract cannot state', () => {
    expect(artifactOnlyMemberNames()).toEqual(['target', 'composition']);
    // The reason is the fact the list owns: an artifact-only member says why it cannot be
    // authored, so the next one has to state its own rather than join an unexplained set.
    expect(ARTIFACT_ONLY_MEMBERS.map((entry) => entry.member)).toEqual(['target', 'composition']);
    expect(ARTIFACT_ONLY_MEMBERS[0]?.reason).toMatch(/compile option/);
    expect(ARTIFACT_ONLY_MEMBERS[1]?.reason).toMatch(/composition/);
  });

  it('admits a dataset pin that binds the table bytes', () => {
    expect(
      diagnosticsOf({
        ...COMPOSED,
        datasets: [{ tableId: 't_codes', tableVersion: 1, sha256: 'a'.repeat(64) }],
      }),
    ).toEqual([]);
  });

  it('refuses a dataset pin that carries no digest', () => {
    expect(
      diagnosticsOf({ ...COMPOSED, datasets: [{ tableId: 't_codes', tableVersion: 1 }] }),
    ).toEqual([expect.stringContaining('SCHEMA_INVALID $.datasets[0].sha256')]);
  });

  it('refuses a dataset digest that is not lowercase hexadecimal SHA-256', () => {
    expect(
      diagnosticsOf({
        ...COMPOSED,
        datasets: [{ tableId: 't_codes', tableVersion: 1, sha256: 'NOT-A-DIGEST' }],
      }),
    ).toEqual([expect.stringContaining('SCHEMA_INVALID $.datasets[0].sha256')]);
  });

  it('refuses an authored dataset digest through the closed metaschema', () => {
    // The member is the build's, not the draft's: an author states a table and a version, and the
    // compile binds the bytes it resolved. The authored contract must therefore refuse `sha256`
    // rather than let a hand-written value look like a pin.
    const authored = {
      schemaId: 's_authored_pin',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      datasets: [{ tableId: 't_codes', tableVersion: 1, sha256: 'a'.repeat(64) }],
    };
    expect(
      validateCompiledDocument(authored).map((entry) => `${entry.code} ${entry.path}`),
    ).toContain('SCHEMA_INVALID $.datasets[0].sha256');
  });

  it('refuses an authored target through the closed metaschema', async () => {
    const source = withRootMember(await fixture('schema.rich.json'), '"target": "client",');
    const inspected = inspectSchemaDocument(source);
    expect(inspected.ok).toBe(false);
    if (inspected.ok) return;
    expect(inspected.diagnostics.map((entry) => `${entry.code} ${entry.path}`)).toContain(
      'SCHEMA_INVALID $.target',
    );
  });

  it('accepts a composed artifact that carries every artifact-only member', () => {
    expect(diagnosticsOf(COMPOSED)).toEqual([]);
  });

  it('refuses a member the artifact contract does not own', () => {
    expect(diagnosticsOf({ ...COMPOSED, surprise: true })).toEqual([
      expect.stringContaining('SCHEMA_INVALID $.surprise'),
    ]);
  });

  it('refuses a composed artifact missing its artifact-only target', () => {
    const missing = Object.fromEntries(
      Object.entries(COMPOSED).filter(([member]) => member !== 'target'),
    );
    expect(diagnosticsOf(missing)).toEqual([expect.stringContaining('SCHEMA_INVALID $.target')]);
  });

  it('refuses a target outside the two tiers', () => {
    expect(diagnosticsOf({ ...COMPOSED, target: 'edge' })).toEqual([
      expect.stringContaining('SCHEMA_INVALID $.target'),
    ]);
  });

  it('narrows only a tier the check admitted', () => {
    expect(compiledTargetOf('server')).toBe('server');
    expect(compiledTargetOf('client')).toBe('client');
    expect(() => compiledTargetOf('edge')).toThrow(/outside the two tiers/);
  });

  it('admits the composed form of a real compile, server default included', async () => {
    const source = await fixture('schema.rich.json');
    const server = compile(source);
    expect(server.ok).toBe(true);
    if (!server.ok) return;
    expect(validateCompiledArtifact({ ...server.schema, target: 'server' })).toEqual([]);

    const client = compile(source, { target: 'client' });
    expect(client.ok).toBe(true);
    if (!client.ok) return;
    expect(client.schema.target).toBe('client');
    expect(validateCompiledArtifact(client.schema)).toEqual([]);
  });
});
