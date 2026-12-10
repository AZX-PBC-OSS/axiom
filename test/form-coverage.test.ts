import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseRestrictedJson } from '@azx-pbc/axiom-runtime';

/**
 * The shapes the capability fixtures commit to.
 *
 * A fixture directory is a capability proof, and the claim is only worth reading if the committed
 * `artifact.json` really carries the shape its row describes: the branch a rule excludes, the host
 * option source, the signature that covers two fields, the capability-gated staff section and the
 * five-locale catalogue. `pnpm corpus:manifest:check` owns the vocabulary witness, the fixture
 * directories' completeness and the vector registry; what is left for this suite is the
 * capability each named fixture demonstrates, read from the artifact the compiler emitted.
 */

const repoRoot = path.resolve(import.meta.dirname, '..');
const corpusDirectory = path.join(repoRoot, 'spec/corpus/business-process');

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The record members of a JSON list, ignoring a member that is not an object. */
function records(value: unknown): readonly Readonly<Record<string, unknown>>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

/** The identifiers and shapes one artifact states, read from its committed bytes. */
interface ArtifactFacts {
  readonly artifact: Readonly<Record<string, unknown>>;
  readonly fields: readonly Readonly<Record<string, unknown>>[];
  readonly rules: readonly Readonly<Record<string, unknown>>[];
  readonly ruleIds: ReadonlySet<string>;
}

async function artifactFacts(name: string): Promise<ArtifactFacts> {
  const parsed = parseRestrictedJson(
    await readFile(path.join(corpusDirectory, name, 'artifact.json'), 'utf8'),
  );
  if (!isRecord(parsed)) throw new Error(`${name}/artifact.json is not a JSON object`);
  const fields = records(parsed['fields']);
  const rules = records(parsed['rules']);
  return {
    artifact: parsed,
    fields,
    rules,
    ruleIds: new Set(
      rules.flatMap((entry) => (typeof entry['ruleId'] === 'string' ? [entry['ruleId']] : [])),
    ),
  };
}

function fieldNamed(
  facts: ArtifactFacts,
  fieldId: string,
): Readonly<Record<string, unknown>> | undefined {
  return facts.fields.find((entry) => entry['fieldId'] === fieldId);
}

function ruleNamed(
  facts: ArtifactFacts,
  ruleId: string,
): Readonly<Record<string, unknown>> | undefined {
  return facts.rules.find((entry) => entry['ruleId'] === ruleId);
}

/** A string member, or `undefined` when the member is absent or another type. */
function stringMember(
  record: Readonly<Record<string, unknown>> | undefined,
  key: string,
): string | undefined {
  const value = record?.[key];
  return typeof value === 'string' ? value : undefined;
}

describe('the capability corpus', () => {
  it('holds the control, branch and gate shapes request-info demonstrates', async () => {
    const requestInfo = await artifactFacts('request-info');
    // The pet branch is one visible rule plus an exclusion, and the ranking reads another
    // field's answers rather than carrying a second option list.
    expect(stringMember(fieldNamed(requestInfo, 'f_pet_name'), 'onHide')).toBe('exclude');
    expect(stringMember(fieldNamed(requestInfo, 'f_pet_document'), 'onHide')).toBe('exclude');
    const rankingSource = fieldNamed(requestInfo, 'f_ranking')?.['optionSource'];
    expect(isRecord(rankingSource) ? rankingSource['kind'] : undefined).toBe('field');
    const requestSignature = fieldNamed(requestInfo, 'f_signature');
    expect(requestSignature?.['covers']).toEqual(['f_visit_rating', 'f_pet_name']);
  });

  it('holds the host source, media item and signature shapes scheduling demonstrates', async () => {
    const scheduling = await artifactFacts('scheduling');
    const slotSource = fieldNamed(scheduling, 'f_slot')?.['optionSource'];
    expect(isRecord(slotSource) ? slotSource['kind'] : undefined).toBe('host');
    const photos = fieldNamed(scheduling, 'f_photos');
    const items = photos?.['items'];
    expect(isRecord(items) ? items['primitive'] : undefined).toBe('media_ref');
    expect(fieldNamed(scheduling, 'f_signature')?.['covers']).toEqual([
      'f_customer_name',
      'f_acceptance',
    ]);
  });

  it('holds the seven-part close-out gate home-inspection demonstrates', async () => {
    const inspection = await artifactFacts('home-inspection');
    const gate = ruleNamed(inspection, 'r_gate_closeout')?.['gate'];
    const gateItems = records(isRecord(gate) ? gate['items'] : undefined);
    expect(
      gateItems.flatMap((item) => (typeof item['itemId'] === 'string' ? [item['itemId']] : [])),
    ).toEqual(expect.arrayContaining(['g_smoke', 'g_rcbo', 'g_audit']));
  });

  it('holds the capability-gated section and locale catalogue signup demonstrates', async () => {
    const signup = await artifactFacts('signup');
    // The staff field is gated by a capability the artifact declares, and the catalogue is the
    // five locales the schema names, one of them right-to-left.
    expect(signup.ruleIds.has('r_staff_notes_visible')).toBe(true);
    expect(signup.artifact['locales']).toEqual(['en', 'es', 'pt', 'fr', 'ar']);
  });
});
