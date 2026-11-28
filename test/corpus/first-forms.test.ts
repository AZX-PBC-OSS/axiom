import { readFileSync } from 'node:fs';
import path from 'node:path';
import { compile, compileDatasetInstallation } from '@azx-pbc/axiom-compiler';
import type { CompiledDatasetDeclaration } from '@azx-pbc/axiom-compiler';
import {
  canonicalHash,
  canonicalizeRestricted,
  createEngine,
  evaluate,
  exportSubmission,
  parseRestrictedJson,
  sha256Hex,
  toEvaluationEnv,
  toEvaluationInput,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  EvaluationReport,
} from '@azx-pbc/axiom-runtime';
import { checkReadiness, verifyArtifactHash } from '@azx-pbc/axiom-runtime/cache';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { describe, expect, it } from 'vitest';

/**
 * The four small forms a first adopter builds first.
 *
 * Each is a real authored document: `schema.json` compiles to the committed `artifact.json` byte
 * for byte, the booking form's decision table compiles to `dataset.json`, `fixture.json` pins both
 * digests, and `vector.json` is the report the runtime answers for the request it states. No
 * artifact here is hand-edited, and this suite is the gate that keeps it that way.
 *
 * The pet case is proved beyond its one passing vector: the conditional text field is absent
 * from the submission when not revealed, its value survives a reveal/hide/reveal cycle because
 * `onHide: "exclude"` decides the projection rather than the draft, and its `required` rule fires
 * only while the reveal predicate holds. Those are the three claims the product owner's shape
 * rests on, and none of them is visible in a single report.
 */

const repoRoot = path.resolve(import.meta.dirname, '../..');
const corpusDirectory = path.join(repoRoot, 'spec/corpus/business-process');

const FIXTURES = ['lead-form', 'booking-form', 'feedback-form', 'pet-branch'] as const;
type FixtureName = (typeof FIXTURES)[number];

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown, at: string): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) throw new Error(`${at} must be a JSON object`);
  return value;
}

function text(value: unknown, at: string): string {
  if (typeof value !== 'string') throw new Error(`${at} must be a string`);
  return value;
}

function list(value: unknown, at: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new Error(`${at} must be a list`);
  return value;
}

function readText(file: string): string {
  return readFileSync(file, 'utf8');
}

function isCompiledSchema(value: unknown): value is CompiledSchema {
  return (
    isRecord(value) &&
    typeof value['schemaId'] === 'string' &&
    typeof value['schemaVersion'] === 'number' &&
    value['exprVersion'] === 1 &&
    Array.isArray(value['fields'])
  );
}

interface FixturePin {
  readonly artifactSha256: string;
  readonly artifactCanonicalSha256: string;
  readonly datasets: readonly { readonly file: string }[];
}

function readPin(name: FixtureName): FixturePin {
  const pin = record(
    parseRestrictedJson(readText(path.join(corpusDirectory, name, 'fixture.json'))),
    `${name}/fixture.json`,
  );
  const datasets = list(pin['datasets'], `${name}/fixture.json $.datasets`).map((entry, index) => ({
    file: text(
      record(entry, `${name}/fixture.json $.datasets[${String(index)}]`)['file'],
      `${name}/fixture.json $.datasets[${String(index)}].file`,
    ),
  }));
  return {
    artifactSha256: text(pin['artifactSha256'], `${name}/fixture.json $.artifactSha256`),
    artifactCanonicalSha256: text(
      pin['artifactCanonicalSha256'],
      `${name}/fixture.json $.artifactCanonicalSha256`,
    ),
    datasets,
  };
}

function datasetSources(name: FixtureName, pin: FixturePin) {
  return pin.datasets.map((entry) => ({
    format: 'json' as const,
    text: readText(path.join(corpusDirectory, name, entry.file)),
  }));
}

function datasetDeclarations(
  name: FixtureName,
  pin: FixturePin,
): readonly CompiledDatasetDeclaration[] {
  if (pin.datasets.length === 0) return [];
  const installation = compileDatasetInstallation(datasetSources(name, pin));
  if (!installation.ok) {
    throw new Error(
      `${name}: its dataset sources do not compile:\n${installation.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
        .join('\n')}`,
    );
  }
  return installation.datasets.map((dataset) => dataset.declaration);
}

function tableDocuments(name: FixtureName, pin: FixturePin) {
  if (pin.datasets.length === 0) return [];
  const installation = compileDatasetInstallation(datasetSources(name, pin));
  if (!installation.ok) throw new Error(`${name}: its dataset sources do not compile`);
  return installation.datasets.map((dataset) => dataset.document);
}

interface FixtureVector {
  readonly vectorId: string;
  readonly input: EvaluationInput;
  readonly env: EvaluationEnv;
  readonly expectedReport: Readonly<Record<string, unknown>>;
}

function readVector(name: FixtureName): FixtureVector {
  const source = record(
    parseRestrictedJson(readText(path.join(corpusDirectory, name, 'vector.json'))),
    `${name}/vector.json`,
  );
  const expected = record(source['expectedReport'], `${name}/vector.json $.expectedReport`);
  return {
    vectorId: text(source['vectorId'], `${name}/vector.json $.vectorId`),
    input: toEvaluationInput(source['input']),
    env: toEvaluationEnv(source['env']),
    expectedReport: expected,
  };
}

function readArtifact(name: FixtureName): {
  readonly schema: CompiledSchema;
  readonly bytes: Uint8Array;
} {
  const bytes = new Uint8Array(readFileSync(path.join(corpusDirectory, name, 'artifact.json')));
  const parsed = parseRestrictedJson(new TextDecoder().decode(bytes));
  if (!isCompiledSchema(parsed)) throw new Error(`${name}/artifact.json is not a compiled schema`);
  return { schema: parsed, bytes };
}

function ruleOf(report: EvaluationReport, ruleId: string) {
  return report.rules.find((rule) => rule.ruleId === ruleId);
}

function gateItemOf(report: EvaluationReport, gateId: string, itemId: string) {
  const gate = report.gates?.[gateId];
  if (gate === undefined || !('items' in gate)) return undefined;
  return gate.items.find((item) => item.itemId === itemId);
}

describe.each(FIXTURES)('%s', (name) => {
  const pin = readPin(name);

  it('recompiles schema.json to the committed artifact byte for byte', () => {
    // The committed artifact is version-independent; measure the same bytes a fixture build does.
    const result = compile(readText(path.join(corpusDirectory, name, 'schema.json')), {
      producerVersion: null,
      datasets: datasetDeclarations(name, pin),
    });
    if (!result.ok) {
      throw new Error(
        `${name}/schema.json no longer compiles:\n${JSON.stringify(result.diagnostics, null, 2)}`,
      );
    }
    expect(`${JSON.stringify(result.schema, null, 2)}\n`).toBe(
      readText(path.join(corpusDirectory, name, 'artifact.json')),
    );
  });

  it('pins the artifact bytes and the canonical artifact the offline client admits', () => {
    const artifact = readArtifact(name);
    expect(verifyArtifactHash({ bytes: artifact.bytes }, pin.artifactSha256)).toBe(true);
    expect(canonicalHash(artifact.schema)).toBe(pin.artifactCanonicalSha256);
  });

  it('compiles its dataset sources to the committed dataset.json', () => {
    if (pin.datasets.length === 0) {
      expect(pin.datasets).toEqual([]);
      return;
    }
    const committed = record(
      parseRestrictedJson(readText(path.join(corpusDirectory, name, 'dataset.json'))),
      `${name}/dataset.json`,
    );
    const emitted = list(committed['tables'], `${name}/dataset.json $.tables`);
    expect(emitted.map((table) => canonicalHash(table)).sort()).toEqual(
      tableDocuments(name, pin)
        .map((table) => canonicalHash(table))
        .sort(),
    );
  });

  it('states the tables its artifact pins, ready at the record date', () => {
    const artifact = readArtifact(name);
    const required = (artifact.schema.datasets ?? []).map((ref) => ({
      artifactId: ref.tableId,
      artifactVersion: ref.tableVersion,
      sha256: ref.sha256,
    }));
    if (required.length === 0) {
      expect(required).toEqual([]);
      return;
    }
    const recordDate = record(
      parseRestrictedJson(readText(path.join(corpusDirectory, name, 'vector.json'))),
      `${name}/vector.json`,
    )['env'];
    const date = isRecord(recordDate) ? recordDate['recordDate'] : undefined;
    if (typeof date !== 'string') throw new Error(`${name}: a table needs a record date`);
    const available = tableDocuments(name, pin).map((table) => ({
      artifactId: table.tableId,
      artifactVersion: table.tableVersion,
      sha256: canonicalHash(table),
      ...(table.binding === undefined ? {} : { binding: table.binding }),
      ...(table.effectiveFrom === undefined ? {} : { effectiveFrom: table.effectiveFrom }),
      ...(table.effectiveTo === undefined ? {} : { effectiveTo: table.effectiveTo }),
    }));
    const readiness = checkReadiness(required, available, { from: date, to: date });
    expect(readiness.missing).toEqual([]);
    expect(readiness.stale).toEqual([]);
  });

  it('answers its vector with the committed report', () => {
    const artifact = readArtifact(name);
    const vector = readVector(name);
    const tables = tableDocuments(name, pin);
    const report = evaluate(
      artifact.schema,
      vector.input,
      tables.length === 0 ? vector.env : { ...vector.env, lookup: new MemoryLookupStore(tables) },
    );
    expect(canonicalizeRestricted(report)).toBe(canonicalizeRestricted(vector.expectedReport));
    expect(report.reportHash).toBe(
      text(vector.expectedReport['reportHash'], `${name}/vector.json $.expectedReport.reportHash`),
    );
    expect(report.status).toBe('PASS');
  });
});

describe('the pet branch the product owner named', () => {
  const artifact = readArtifact('pet-branch').schema;

  const hidden = {
    f_has_pet: true,
    f_pet_kinds: ['dog'],
    f_pet_other: 'Bearded dragon',
  };
  const revealed = {
    f_has_pet: true,
    f_pet_kinds: ['dog', 'other'],
    f_pet_other: 'Bearded dragon',
  };

  it('keeps the declared multiselect closed and puts freeform entry in its own field', () => {
    const kinds = artifact.fields.find((field) => field.fieldId === 'f_pet_kinds');
    const other = artifact.fields.find((field) => field.fieldId === 'f_pet_other');
    expect(kinds?.primitive).toBe('array');
    expect(kinds?.items?.primitive).toBe('string');
    expect(kinds?.options?.map((option) => option.code)).toEqual([
      'dog',
      'cat',
      'lizard',
      'bird',
      'other',
    ]);
    expect(other?.primitive).toBe('string');
    expect(other?.control).toBe('text');
    expect(other?.onHide).toBe('exclude');
  });

  it('omits the other field from the submission while it is not revealed', () => {
    const report = evaluate(artifact, { values: hidden }, { tier: 'client' });
    const submission = exportSubmission(artifact, { values: hidden }, { tier: 'client' });
    expect('f_pet_other' in submission).toBe(false);
    expect(submission['f_pet_kinds']).toEqual(['dog']);
    expect(ruleOf(report, 'r_f_pet_other_visible')?.status).toBe('FAIL');
    // A required rule's status is its condition: it is not required while it is not revealed.
    expect(ruleOf(report, 'r_f_pet_other_required')?.status).toBe('FAIL');
    expect(gateItemOf(report, 'r_gate_pet', 'g_required')?.status).toBe('PASS');
    expect(report.status).toBe('PASS');
  });

  it('fires the required rule when revealed and catches the empty value at the gate', () => {
    const report = evaluate(
      artifact,
      { values: { f_has_pet: true, f_pet_kinds: ['other'] } },
      { tier: 'client' },
    );
    expect(ruleOf(report, 'r_f_pet_other_visible')?.status).toBe('PASS');
    expect(ruleOf(report, 'r_f_pet_other_required')?.status).toBe('PASS');
    expect(gateItemOf(report, 'r_gate_pet', 'g_required')?.status).toBe('FAIL');
    expect(report.status).toBe('FAIL');
  });

  it('keeps the captured value through a reveal, hide and reveal cycle', () => {
    const session = createEngine(artifact, {
      input: {
        values: revealed,
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
      ports: {},
    });
    expect(session.exportSubmission()['f_pet_other']).toBe('Bearded dragon');

    expect(session.setValue({ fieldId: 'f_pet_kinds' }, ['dog'], 'user').outcome).toBe('committed');
    expect(session.exportSubmission()['f_pet_other']).toBeUndefined();
    expect(session.values()['f_pet_other']).toBe('Bearded dragon');
    expect(ruleOf(session.report(), 'r_f_pet_other_required')?.status).toBe('FAIL');

    expect(session.setValue({ fieldId: 'f_pet_kinds' }, ['dog', 'other'], 'user').outcome).toBe(
      'committed',
    );
    expect(session.exportSubmission()['f_pet_other']).toBe('Bearded dragon');
    expect(ruleOf(session.report(), 'r_f_pet_other_required')?.status).toBe('PASS');
  });
});

describe('the other progressive forms exclude what they hide', () => {
  it('drops a referrer and a budget note that their reveal predicates do not reach', () => {
    const artifact = readArtifact('lead-form').schema;
    const values = {
      f_full_name: 'Amara Okafor',
      f_email: 'amara@example.com',
      f_phone: '+14155550123',
      f_source: 'search',
      f_referrer: 'Jonas Reed',
      f_budget: { minor: '900000', currency: 'AUD', scale: 2 },
      f_budget_note: 'Not shown above the threshold.',
      f_consent: true,
    };
    const submission = exportSubmission(artifact, { values }, { tier: 'client' });
    expect('f_referrer' in submission).toBe(false);
    expect('f_budget_note' in submission).toBe(false);
    expect(submission['f_source']).toBe('search');
  });

  it('hides the budget note before a budget is entered, and names the gap at the gate', () => {
    const artifact = readArtifact('lead-form').schema;
    const values = {
      f_full_name: 'Amara Okafor',
      f_email: 'amara@example.com',
      f_phone: '+14155550123',
      f_source: 'search',
      f_referrer: 'Jonas Reed',
      f_budget_note: 'No budget has been entered yet.',
      f_consent: true,
    };
    const report = evaluate(artifact, { values }, { tier: 'client' });
    const submission = exportSubmission(artifact, { values }, { tier: 'client' });
    expect('f_budget_note' in submission).toBe(false);
    expect('f_referrer' in submission).toBe(false);
    expect(ruleOf(report, 'r_budget_note_visible')?.status).toBe('FAIL');
    // The required rule says the field is required now; only the gate fold sees that it is absent.
    expect(ruleOf(report, 'r_budget_required')?.status).toBe('PASS');
    expect(gateItemOf(report, 'r_gate_lead', 'g_required')?.status).toBe('FAIL');
    expect(report.status).toBe('FAIL');
  });

  it('drops a contact email when the respondent declines contact', () => {
    const artifact = readArtifact('feedback-form').schema;
    const values = {
      f_rating: 4,
      f_topics: ['punctuality'],
      f_comment: 'All good.',
      f_may_contact: false,
      f_contact_email: 'amara@example.com',
    };
    const submission = exportSubmission(artifact, { values }, { tier: 'client' });
    expect('f_contact_email' in submission).toBe(false);
    expect(submission['f_may_contact']).toBe(false);
  });
});

describe('the fixture pins', () => {
  it('hash the committed bytes, not the reports', () => {
    for (const name of FIXTURES) {
      const pin = readPin(name);
      const bytes = readFileSync(path.join(corpusDirectory, name, 'artifact.json'));
      expect(sha256Hex(bytes.toString('utf8')), name).toBe(pin.artifactSha256);
    }
  });
});

describe('the feedback rules read a missing comment as missing', () => {
  const artifact = readArtifact('feedback-form').schema;
  const base = { f_topics: ['punctuality'], f_may_contact: false };

  it('fails a low rating with no comment, and with an empty one', () => {
    for (const f_comment of [undefined, '']) {
      const values = {
        ...base,
        f_rating: 2,
        ...(f_comment === undefined ? {} : { f_comment }),
      };
      const report = evaluate(artifact, { values }, { tier: 'client' });
      expect(ruleOf(report, 'r_low_rating_comment')?.status, String(f_comment)).toBe('FAIL');
      expect(gateItemOf(report, 'r_gate_feedback', 'g_low_rating')?.status).toBe('FAIL');
      expect(report.status).toBe('FAIL');
    }
  });

  it('lets a high rating omit the comment instead of turning the record undecided', () => {
    const report = evaluate(artifact, { values: { ...base, f_rating: 4 } }, { tier: 'client' });
    expect(ruleOf(report, 'r_low_rating_comment')?.status).toBe('PASS');
    expect(ruleOf(report, 'r_comment_length')?.status).toBe('PASS');
    expect(report.status).toBe('PASS');
  });
});
