import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { canonicalizeRestricted, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { checkFixtures, writeFixtures } from '../build-fixtures.js';
import { checkVectors, writeVectors } from '../build-vectors.js';
import { FIXTURE_NAMES, fixtureDirectory, loadFixture } from '../artifacts.js';
import type { FixtureDirectoryResolver } from '../fixtures.js';
import { loadPin } from '../pins.js';

/**
 * The documented regeneration loop, proved on a copy of the corpus.
 *
 * The README promises that an authored change is applied by `fixtures --write` and then
 * `vectors --write`. This case makes a real authored change — one new rule in a copied
 * `signup/schema.json` — runs exactly those two functions, and requires the new artifact, the
 * re-pinned `fixture.json` and the re-answered vector to agree with each other. The committed
 * corpus is copied rather than edited, so the test cannot pass by changing the fixtures under
 * the rest of the suite.
 */

const PROBE_RULE_ID = 'r_regeneration_probe';

const scratch = mkdtempSync(path.join(tmpdir(), 'axiom-fixtures-loop-'));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const directoryOf: FixtureDirectoryResolver = (name) => path.join(scratch, name);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The rule identifiers a report states, in member order. */
function ruleIdsOf(report: Readonly<Record<string, unknown>>): readonly string[] {
  const rules = report['rules'];
  if (!Array.isArray(rules)) return [];
  return rules.flatMap((entry) =>
    isRecord(entry) && typeof entry['ruleId'] === 'string' ? [entry['ruleId']] : [],
  );
}

/** The rule identifiers an artifact states, in declaration order. */
function artifactRuleIds(artifact: CompiledSchema): readonly string[] {
  return (artifact.rules ?? []).map((rule) => rule.ruleId);
}

/** The rule the test adds to the copied schema, valid against the fixture's own messages. */
const PROBE_RULE = {
  ruleId: PROBE_RULE_ID,
  kind: 'validate',
  scope: 'record',
  severity: 'warn',
  evaluateOn: 'client',
  messageKey: 'validate.email_shape',
  expr: 'true',
} satisfies Readonly<Record<string, unknown>>;

/** Copies the corpus, then adds one rule to `signup/schema.json`. */
function copyCorpusWithAuthoredChange(): void {
  for (const name of FIXTURE_NAMES) {
    cpSync(fixtureDirectory(name), directoryOf(name), { recursive: true });
  }
  const schemaPath = path.join(directoryOf('signup'), 'schema.json');
  const schema = parseRestrictedJson(readFileSync(schemaPath, 'utf8'));
  if (!isRecord(schema)) throw new Error('signup/schema.json is not a JSON object');
  const rules = schema['rules'];
  if (!Array.isArray(rules)) throw new Error('signup/schema.json states no `rules` list');
  rules.push(PROBE_RULE);
  writeFileSync(schemaPath, `${JSON.stringify(schema, null, 2)}\n`, 'utf8');
}

describe('the two-step regeneration loop', () => {
  it('applies an authored change, re-pins the artifact and re-answers the vector', async () => {
    copyCorpusWithAuthoredChange();

    // The copy starts from the committed pin, so the authored rule is not in the old artifact.
    const before = await loadFixture('signup', directoryOf);
    expect(artifactRuleIds(before.artifact)).not.toContain(PROBE_RULE_ID);

    const written = await writeFixtures(directoryOf);
    expect(written.written).toEqual(
      expect.arrayContaining([
        'signup/artifact.json',
        'home-inspection/artifact.v2.json',
        'scheduling/dataset.json',
      ]),
    );
    expect(written.repinned.some((entry) => entry.startsWith('signup: '))).toBe(true);

    // The first step's own gate passes: every committed file is what the command line emits.
    expect(await checkFixtures(directoryOf)).toEqual([]);

    await writeVectors(directoryOf);
    expect(await checkVectors(directoryOf)).toEqual([]);

    const after = await loadFixture('signup', directoryOf);
    const rules = artifactRuleIds(after.artifact);
    expect(rules).toContain(PROBE_RULE_ID);
    expect(ruleIdsOf(after.vector.expectedReport)).toContain(PROBE_RULE_ID);

    // Both digests the pin commits to moved with the artifact: raw bytes and canonical text.
    const pin = await loadPin('signup', directoryOf);
    expect(pin.artifactSha256).toBe(sha256(after.artifactBytes));
    expect(pin.artifactCanonicalSha256).toBe(
      sha256(new TextEncoder().encode(canonicalizeRestricted(after.artifact))),
    );

    // The committed corpus was never the one edited.
    const committed = await loadFixture('signup');
    expect(artifactRuleIds(committed.artifact)).not.toContain(PROBE_RULE_ID);
  }, 180_000);
});
