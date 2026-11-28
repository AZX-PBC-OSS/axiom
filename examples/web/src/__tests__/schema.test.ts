import { describe, expect, it } from 'vitest';
import { FIXTURES } from '@azx-pbc/example-shared/fixtures';
import {
  readArtifact,
  readArtifactPin,
  readTables,
  readVector,
} from '@azx-pbc/example-shared/fixtures';

describe('the fixture boundary', () => {
  it('narrows every bundled artifact to the compiled contract', () => {
    for (const fixture of FIXTURES) {
      const artifact = readArtifact(fixture.artifact, `${fixture.name}/artifact.json`);
      expect(artifact.fields.length).toBeGreaterThan(0);
      expect(artifact.exprVersion).toBe(1);
      expect(artifact.layout?.length ?? 0).toBeGreaterThan(0);
    }
  });

  it('refuses a document that is not a compiled artifact', () => {
    // The message is the runtime's, not the application's: admission is the library's job, and a
    // host that restated these checks would drift from it.
    expect(() => readArtifact({ schemaId: 'x', schemaVersion: 1, exprVersion: 2 }, 'bad')).toThrow(
      /states exprVersion 2; this runtime implements 1/u,
    );
    expect(() => readArtifact({ schemaId: 'x', schemaVersion: 1, exprVersion: 1 }, 'bad')).toThrow(
      /states no field list/u,
    );
    expect(() => readArtifact({ schemaId: 'x', exprVersion: 1 }, 'bad')).toThrow(
      /states no integer schemaVersion/u,
    );
  });

  it('reads the declared page layout and refuses one that is not a list', () => {
    expect(() =>
      readArtifact(
        {
          schemaId: 'x',
          schemaVersion: 1,
          exprVersion: 1,
          fields: [],
          messages: {},
          layout: 'nope',
        },
        'bad',
      ),
    ).toThrow(/states layout as "nope"; this runtime reads a list/u);
  });

  it('reads each fixture digest pin', () => {
    for (const fixture of FIXTURES) {
      expect(readArtifactPin(fixture.pin, `${fixture.name}/fixture.json`)).toMatch(
        /^[0-9a-f]{64}$/,
      );
    }
  });

  it('reads the vector input, environment and expected report', () => {
    for (const fixture of FIXTURES) {
      const vector = readVector(fixture.vector, `${fixture.name}/vector.json`);
      expect(Object.keys(vector.input.values).length).toBeGreaterThan(0);
      expect(vector.expectedReport['reportHash']).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('reads the tables a fixture ships and nothing when it ships none', () => {
    const signup = FIXTURES.find((fixture) => fixture.name === 'signup');
    const scheduling = FIXTURES.find((fixture) => fixture.name === 'scheduling');
    if (signup === undefined || scheduling === undefined) throw new Error('fixtures are missing');
    expect(readTables(signup.tables, 'signup/dataset.json')).toEqual([]);
    expect(readTables(scheduling.tables, 'scheduling/dataset.json')).toHaveLength(2);
    expect(() => readTables({ tables: [{}] }, 'bad')).toThrow(/no tableId/);
  });
});
