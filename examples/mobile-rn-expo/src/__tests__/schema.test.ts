import { describe, expect, it } from 'vitest';
import { FIXTURES, SERVED_FIXTURES } from '../artifacts';
import { readArtifact, readArtifactPin, readTables, readVector } from '../schema';

describe('the fixture boundary on the device', () => {
  it('narrows every bundled artifact to the compiled contract', () => {
    for (const fixture of SERVED_FIXTURES) {
      const artifact = readArtifact(fixture.artifact, `${fixture.name}/artifact.json`);
      expect(artifact.fields.length).toBeGreaterThan(0);
      expect(artifact.exprVersion).toBe(1);
      // A fixture the device cannot lay out would render nothing, so every bundled one has a
      // page layout the renderer can walk.
      expect(artifact.layout?.length ?? 0).toBeGreaterThan(0);
    }
  });

  it('refuses a document that is not a compiled artifact', () => {
    // The message is the runtime's, on both platforms: admission is the library's job.
    expect(() => readArtifact({ schemaId: 'x', schemaVersion: 1, exprVersion: 2 }, 'bad')).toThrow(
      /states exprVersion 2; this runtime implements 1/u,
    );
    expect(() => readArtifact({ schemaId: 'x', schemaVersion: 1, exprVersion: 1 }, 'bad')).toThrow(
      /states no field list/u,
    );
  });

  it('reads each fixture digest pin', () => {
    for (const fixture of SERVED_FIXTURES) {
      expect(readArtifactPin(fixture.pin, `${fixture.name}/fixture.json`)).toMatch(
        /^[0-9a-f]{64}$/,
      );
    }
  });

  it('reads the vector input, environment and expected report', () => {
    for (const fixture of SERVED_FIXTURES) {
      const vector = readVector(fixture.vector, `${fixture.name}/vector.json`);
      expect(Object.keys(vector.input.values).length).toBeGreaterThan(0);
      expect(vector.expectedReport['reportHash']).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('reads the tables a fixture ships and nothing when it ships none', () => {
    const signup = FIXTURES.find((fixture) => fixture.name === 'signup');
    const home = FIXTURES.find((fixture) => fixture.name === 'home-inspection');
    if (signup === undefined || home === undefined) throw new Error('fixtures are missing');
    expect(readTables(signup.tables, 'signup/dataset.json')).toEqual([]);
    expect(readTables(home.tables, 'home-inspection/dataset.json')).toHaveLength(2);
    expect(() => readTables({ tables: [{}] }, 'bad')).toThrow(/no tableId/);
  });
});
