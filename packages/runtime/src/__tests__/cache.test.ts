import { describe, expect, it } from 'vitest';
import { checkReadiness, verifyArtifactHash } from '@azx-pbc/axiom-runtime/cache';
import type { ArtifactRequirement, AvailableArtifact } from '@azx-pbc/axiom-runtime/cache';

const requirements: readonly ArtifactRequirement[] = [
  { artifactId: 't_price', artifactVersion: 3, sha256: 'a'.repeat(64) },
  { artifactId: 't_thresholds', artifactVersion: 1, sha256: 'b'.repeat(64) },
  { artifactId: 't_rules', artifactVersion: 2, sha256: 'c'.repeat(64) },
];

describe('verifyArtifactHash', () => {
  it('accepts the expected digest and refuses any other without throwing', () => {
    const artifact = { bytes: new TextEncoder().encode('axiom') };
    // The digest of "axiom", computed independently of this implementation.
    expect(
      verifyArtifactHash(
        artifact,
        '0acbf84757d057b4eaf593501359e26e0504de13993d6d08f8a383e97bdec5cd',
      ),
    ).toBe(true);
    expect(verifyArtifactHash(artifact, '')).toBe(false);
    expect(() => verifyArtifactHash(artifact, 'f'.repeat(64))).not.toThrow();
    expect(verifyArtifactHash(artifact, 'f'.repeat(64))).toBe(false);
  });

  it('accepts a correct digest without mutating the bytes', () => {
    const bytes = new TextEncoder().encode('café');
    const before = bytes.slice();
    // The digest of "café", computed independently of this implementation.
    expect(
      verifyArtifactHash(
        { bytes },
        '850f7dc43910ff890f8879c0ed26fe697c93a067ad93a7d50f466a7028a9bf4e',
      ),
    ).toBe(true);
    expect(bytes).toEqual(before);
  });
});

describe('checkReadiness', () => {
  const held: readonly AvailableArtifact[] = [
    {
      artifactId: 't_price',
      artifactVersion: 3,
      sha256: 'a'.repeat(64),
      effectiveFrom: '2026-01-01',
      effectiveTo: '2026-07-01',
    },
    // A table that pins to the case states its binding; an unstated one is unverifiable.
    {
      artifactId: 't_thresholds',
      artifactVersion: 1,
      sha256: 'b'.repeat(64),
      binding: 'behavior',
    },
    { artifactId: 't_rules', artifactVersion: 2, sha256: '0'.repeat(64) },
  ];
  const range = { from: '2026-02-01', to: '2026-06-30' };

  it('partitions every requirement into exactly one bucket', () => {
    const report = checkReadiness(requirements, held, range);
    expect(report.available).toEqual([requirements[0], requirements[1]]);
    expect(report.missing).toEqual([requirements[2]]);
    expect(report.stale).toEqual([]);
    const buckets = [...report.available, ...report.missing, ...report.stale];
    expect(buckets).toHaveLength(requirements.length);
  });

  it('treats a window that does not cover the range as stale, not missing', () => {
    const report = checkReadiness(
      [requirements[0] ?? { artifactId: 't_price', artifactVersion: 3, sha256: '' }],
      held,
      {
        from: '2026-07-01',
        to: '2026-07-31',
      },
    );
    expect(report.stale).toHaveLength(1);
    expect(report.missing).toHaveLength(0);
  });

  it('includes the last day of the required range but not the exclusive end', () => {
    const requirement = requirements[0];
    if (requirement === undefined) throw new Error('fixture');
    expect(
      checkReadiness([requirement], held, { from: '2026-01-01', to: '2026-06-30' }).available,
    ).toHaveLength(1);
    expect(
      checkReadiness([requirement], held, { from: '2026-01-01', to: '2026-07-01' }).stale,
    ).toHaveLength(1);
  });

  it('reports a missing artifact and an unverifiable digest as unavailable', () => {
    const report = checkReadiness(
      [
        { artifactId: 't_price', artifactVersion: 4, sha256: 'a'.repeat(64) },
        requirements[2] ?? { artifactId: 't_rules', artifactVersion: 2, sha256: '' },
      ],
      held,
      range,
    );
    expect(report.missing).toHaveLength(2);
    expect(report.available).toHaveLength(0);
  });

  it('treats a windowless data-bound artifact as stale, not as covering everything', () => {
    const requirement: ArtifactRequirement = {
      artifactId: 't_price',
      artifactVersion: 9,
      sha256: 'd'.repeat(64),
    };
    const range = { from: '2026-02-01', to: '2026-02-28' };
    const declared: AvailableArtifact = {
      artifactId: 't_price',
      artifactVersion: 9,
      sha256: 'd'.repeat(64),
      binding: 'data',
    };
    expect(checkReadiness([requirement], [declared], range).stale).toEqual([requirement]);
    // The same artifact declared behavior-bound pins to the case and needs no window.
    expect(
      checkReadiness([requirement], [{ ...declared, binding: 'behavior' }], range).available,
    ).toEqual([requirement]);
  });

  it('treats an inverted required range as covered by nothing', () => {
    // A range whose end precedes its start is not a range any half-open window covers.
    const declared: AvailableArtifact = {
      artifactId: 't_price',
      artifactVersion: 3,
      sha256: 'a'.repeat(64),
      binding: 'data',
      effectiveFrom: '2020-01-01',
      effectiveTo: '2030-01-01',
    };
    const requirement: ArtifactRequirement = {
      artifactId: 't_price',
      artifactVersion: 3,
      sha256: 'a'.repeat(64),
    };
    const inverted = { from: '2026-06-01', to: '2026-01-01' };
    expect(checkReadiness([requirement], [declared], inverted).stale).toEqual([requirement]);
  });

  it('lets a behavior-bound copy cover a range the caller could not parse', () => {
    // A table that never reads a date must not become unverifiable because the date it ignores is
    // malformed; the windowless behavior branch precedes the range guard for exactly that reason.
    const requirement: ArtifactRequirement = {
      artifactId: 't_thresholds',
      artifactVersion: 1,
      sha256: 'b'.repeat(64),
    };
    const behavior: AvailableArtifact = { ...requirement, binding: 'behavior' };
    expect(
      checkReadiness([requirement], [behavior], { from: 'not-a-date', to: 'not-a-date' }).available,
    ).toEqual([requirement]);
  });

  it('refuses an artifact whose clock binding the caller did not state', () => {
    // coverage that cannot be verified is stale. A missing binding would
    // otherwise read as behavior-bound and cover every date a data table never claimed.
    const requirement: ArtifactRequirement = {
      artifactId: 't_price',
      artifactVersion: 6,
      sha256: 'e'.repeat(64),
    };
    const unstated: AvailableArtifact = {
      artifactId: 't_price',
      artifactVersion: 6,
      sha256: 'e'.repeat(64),
    };
    expect(checkReadiness([requirement], [unstated], range).stale).toEqual([requirement]);
    // A stated behavior binding still needs no window.
    expect(
      checkReadiness([requirement], [{ ...unstated, binding: 'behavior' }], range).available,
    ).toEqual([requirement]);
  });

  it('refuses coverage it cannot verify rather than assuming it', () => {
    const unverifiable: readonly AvailableArtifact[] = [
      { artifactId: 't_price', artifactVersion: 3, sha256: 'a'.repeat(64), effectiveFrom: 'soon' },
    ];
    expect(
      checkReadiness(
        [requirements[0] ?? { artifactId: 't_price', artifactVersion: 3, sha256: '' }],
        unverifiable,
        range,
      ).stale,
    ).toHaveLength(1);
    expect(
      checkReadiness(
        [requirements[0] ?? { artifactId: 't_price', artifactVersion: 3, sha256: '' }],
        unverifiable,
        {
          from: 'not-a-date',
          to: '2026-06-30',
        },
      ).stale,
    ).toHaveLength(1);
  });

  it('needs no clock: the same inputs always give the same answer', () => {
    expect(checkReadiness(requirements, held, range)).toEqual(
      checkReadiness(requirements, held, range),
    );
  });
});

describe('verifyArtifactHash holds a real artifact', () => {
  it('answers true for the bytes it holds, and false for one flipped byte', () => {
    const bytes = new TextEncoder().encode('axiom');
    const artifact = { bytes };
    // The digest of "axiom", computed independently of this implementation.
    const expected = '0acbf84757d057b4eaf593501359e26e0504de13993d6d08f8a383e97bdec5cd';
    expect(verifyArtifactHash(artifact, expected)).toBe(true);
    const flipped = new Uint8Array(bytes);
    flipped[0] = (flipped[0] ?? 0) ^ 1;
    expect(verifyArtifactHash({ bytes: flipped }, expected)).toBe(false);
  });
});
