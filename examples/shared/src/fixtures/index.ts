/**
 * The committed-fixture loader: the four business-process fixtures this repository publishes,
 * the boundary that admits their files, and the offline gate that decides whether this device
 * may evaluate them.
 *
 * A host that compiles its own document never imports this entry; it exists so the Web example
 * and any other fixture-driven host read the committed corpus the same way.
 */
export { COVERAGE_FIXTURES, FIXTURES } from './artifacts';
export type { FixtureSource } from './artifacts';
export { admitFixture, evaluateAdmitted } from './readiness';
export type { AdmittedFixture, FixtureAdmission, RefusedFixture } from './readiness';
export { readArtifact, readArtifactPin, readTables, readVector } from './schema';
export type { VectorDocument } from './schema';
