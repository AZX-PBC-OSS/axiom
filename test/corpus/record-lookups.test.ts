import { readFileSync } from 'node:fs';
import path from 'node:path';
import { compile, compileDatasetInstallation } from '@azx-pbc/axiom-compiler';
import type { CompiledDatasetDeclaration } from '@azx-pbc/axiom-compiler';
import {
  canonicalHash,
  canonicalizeRestricted,
  createEngine,
  evaluate,
  fieldKey,
  isWireValue,
  parseRestrictedJson,
  toEvaluationEnv,
  toEvaluationInput,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  EvaluationReport,
  LookupTableDocument,
  OptionItem,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore, resolveDatasetPins } from '@azx-pbc/axiom-runtime/lookup';
import { describe, expect, it } from 'vitest';

/**
 * The record-lookups fixture, proved through the doors the corpus uses.
 *
 * `schema.json` compiles byte for byte to `artifact.json`, the four dataset sources compile to
 * `dataset.json`, `fixture.json` pins both publications, and the three vectors and the retained
 * successor answer are what the runtime reports. The suite also holds the two shapes a report
 * cannot show: the host loader keyed by a declared dependency, and the one-version-per-artifact
 * pin that makes effective dating a publication question rather than a single-artifact switch.
 */

const repoRoot = path.resolve(import.meta.dirname, '../..');
const directory = path.join(repoRoot, 'spec/corpus/business-process/record-lookups');

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, at: string): string {
  if (typeof value !== 'string') throw new Error(`${at} must be a string`);
  return value;
}

function record(value: unknown, at: string): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) throw new Error(`${at} must be a JSON object`);
  return value;
}

function list(value: unknown, at: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new Error(`${at} must be a list`);
  return value;
}

function readText(file: string): string {
  return readFileSync(path.join(directory, file), 'utf8');
}

/** The committed artifact, narrowed to the members this suite reads. */
function isCompiledSchema(value: unknown): value is CompiledSchema {
  return (
    isRecord(value) &&
    typeof value['schemaId'] === 'string' &&
    typeof value['schemaVersion'] === 'number' &&
    value['exprVersion'] === 1 &&
    Array.isArray(value['fields'])
  );
}

function readArtifact(file: string): CompiledSchema {
  const value = parseRestrictedJson(readText(file));
  if (!isCompiledSchema(value)) throw new Error(`${file} is not a compiled artifact`);
  return value;
}

interface FixturePin {
  readonly artifactSha256: string;
  readonly artifactCanonicalSha256: string;
  readonly datasets: readonly string[];
  readonly successor?: {
    readonly source: string;
    readonly artifact: string;
    readonly artifactSha256: string;
    readonly artifactCanonicalSha256: string;
  };
}

function readPin(): FixturePin {
  const pin = record(parseRestrictedJson(readText('fixture.json')), 'fixture.json');
  const successor = pin['successor'];
  return {
    artifactSha256: text(pin['artifactSha256'], 'fixture.json $.artifactSha256'),
    artifactCanonicalSha256: text(
      pin['artifactCanonicalSha256'],
      'fixture.json $.artifactCanonicalSha256',
    ),
    datasets: list(pin['datasets'], 'fixture.json $.datasets').map((entry, index) =>
      text(
        record(entry, `fixture.json $.datasets[${String(index)}]`)['file'],
        `fixture.json $.datasets[${String(index)}].file`,
      ),
    ),
    ...(isRecord(successor)
      ? {
          successor: {
            source: text(successor['source'], 'fixture.json $.successor.source'),
            artifact: text(successor['artifact'], 'fixture.json $.successor.artifact'),
            artifactSha256: text(
              successor['artifactSha256'],
              'fixture.json $.successor.artifactSha256',
            ),
            artifactCanonicalSha256: text(
              successor['artifactCanonicalSha256'],
              'fixture.json $.successor.artifactCanonicalSha256',
            ),
          },
        }
      : {}),
  };
}

function datasetSources(pin: FixturePin) {
  return pin.datasets.map((file) => ({ format: 'json' as const, text: readText(file) }));
}

function datasetInstallation(pin: FixturePin) {
  const installation = compileDatasetInstallation(datasetSources(pin));
  if (!installation.ok) {
    throw new Error(
      `dataset sources do not compile:\n${installation.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
        .join('\n')}`,
    );
  }
  return installation;
}

function declarations(pin: FixturePin): readonly CompiledDatasetDeclaration[] {
  return datasetInstallation(pin).datasets.map((dataset) => dataset.declaration);
}

function tables(pin: FixturePin): readonly LookupTableDocument[] {
  return datasetInstallation(pin).datasets.map((dataset) => dataset.document);
}

interface Vector {
  readonly vectorId: string;
  readonly input: EvaluationInput;
  readonly env: EvaluationEnv;
  readonly expectedReport: Readonly<Record<string, unknown>>;
}

function readVector(file: string): Vector {
  const value = record(parseRestrictedJson(readText(file)), file);
  return {
    vectorId: text(value['vectorId'], `${file} $.vectorId`),
    input: toEvaluationInput(value['input']),
    env: toEvaluationEnv(value['env']),
    expectedReport: record(value['expectedReport'], `${file} $.expectedReport`),
  };
}

/** Evaluate one record against a catalog, exactly as the corpus vectors state it. */
function answer(
  artifact: CompiledSchema,
  vector: Vector,
  catalog: readonly LookupTableDocument[],
): ReturnType<typeof evaluate> {
  return evaluate(artifact, vector.input, {
    ...(vector.env.tier === undefined ? {} : { tier: vector.env.tier }),
    lookup: new MemoryLookupStore(catalog),
  });
}

function rule(report: EvaluationReport, ruleId: string) {
  return report.rules.find((entry) => entry.ruleId === ruleId);
}

function lookups(report: EvaluationReport) {
  return report.lookups;
}

function minorOf(value: unknown): string {
  return text(record(value, 'money value')['minor'], 'money.minor');
}

const pin = readPin();

describe('the record-lookups publication', () => {
  it('recompiles schema.json to the committed artifact byte for byte', () => {
    const result = compile(readText('schema.json'), {
      producerVersion: null,
      datasets: declarations(pin),
    });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
    expect(`${JSON.stringify(result.schema, null, 2)}\n`).toBe(readText('artifact.json'));
  });

  it('compiles the dataset sources to the committed dataset.json', () => {
    const committed = record(parseRestrictedJson(readText('dataset.json')), 'dataset.json');
    const emitted = list(committed['tables'], 'dataset.json $.tables').map((table) =>
      canonicalHash(table),
    );
    expect(emitted.sort()).toEqual(
      tables(pin)
        .map((table) => canonicalHash(table))
        .sort(),
    );
  });

  it('pins both the artifact bytes and its canonical digest', () => {
    const artifact = readArtifact('artifact.json');
    expect(canonicalHash(artifact)).toBe(pin.artifactCanonicalSha256);
    expect(artifact.datasets).toContainEqual(
      expect.objectContaining({ tableId: 't_rates', tableVersion: 1 }),
    );
  });

  it('retains the later publication as a schema the same sources compile', () => {
    const successor = pin.successor;
    if (successor === undefined) throw new Error('fixture.json states no successor');
    const result = compile(readText(successor.source), {
      producerVersion: null,
      datasets: declarations(pin),
    });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
    expect(`${JSON.stringify(result.schema, null, 2)}\n`).toBe(readText(successor.artifact));
    const artifact = readArtifact(successor.artifact);
    expect(canonicalHash(artifact)).toBe(successor.artifactCanonicalSha256);
    expect(artifact.datasets).toContainEqual(
      expect.objectContaining({ tableId: 't_rates', tableVersion: 2 }),
    );
  });

  it('compiles the default writer and the summary readout', () => {
    const artifact = readArtifact('artifact.json');
    const note = artifact.rules?.find((rule) => rule.ruleId === 'r_default_note');
    expect(note?.kind).toBe('defaultCompute');
    expect(note?.overrideFieldId).toBe('f_note_override');
    const card = artifact.layout?.find((node) => node.kind === 'summary_card');
    if (card?.kind !== 'summary_card') throw new Error('the artifact carries no summary card');
    expect(card.readouts?.map((readout) => readout.value)).toEqual([
      { kind: 'path', path: 'f_rate' },
      { kind: 'path', path: 'f_fee' },
    ]);
    expect(card.fields).toEqual(['f_rate', 'f_fee']);
  });

  it('answers its three vectors with the committed reports', () => {
    const artifact = readArtifact('artifact.json');
    const catalog = tables(pin);
    for (const file of ['vector.json', 'server.vector.json', 'rejected.vector.json']) {
      const vector = readVector(file);
      const report = answer(artifact, vector, catalog);
      expect(canonicalizeRestricted(report), file).toBe(
        canonicalizeRestricted(vector.expectedReport),
      );
      expect(report.reportHash, file).toBe(vector.expectedReport['reportHash']);
    }
  });

  it('defers the server approval on the device and decides it on the server', () => {
    const artifact = readArtifact('artifact.json');
    const catalog = tables(pin);
    const device = answer(artifact, readVector('vector.json'), catalog);
    const server = answer(artifact, readVector('server.vector.json'), catalog);
    // The same record, two tiers: the only difference is where the rule was decided.
    expect(readVector('vector.json').input).toEqual(readVector('server.vector.json').input);
    expect(device.status).toBe('DEFERRED');
    expect(server.status).toBe('PASS');
    expect(rule(device, 'r_service_approved')?.['status']).toBe('DEFERRED');
    expect(rule(server, 'r_service_approved')?.['status']).toBe('PASS');
    expect(device.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'DEFERRED_SERVER_CHECK', ruleId: 'r_service_approved' }),
    );
    expect(server.diagnostics).toEqual([]);
    expect(lookups(server)).toContainEqual(
      expect.objectContaining({ tableId: 't_approved_services', hit: true }),
    );
    expect(lookups(device).some((entry) => entry['tableId'] === 't_approved_services')).toBe(false);
  });

  it('refuses a code the published set does not hold', () => {
    const report = answer(
      readArtifact('artifact.json'),
      readVector('rejected.vector.json'),
      tables(pin),
    );
    expect(report.status).toBe('FAIL');
    expect(rule(report, 'r_code_published')?.['status']).toBe('FAIL');
    expect(rule(report, 'r_gate_quote')?.['status']).toBe('FAIL');
    expect(lookups(report)).toContainEqual(
      expect.objectContaining({ tableId: 't_codes', key: ['JOB-900'], hit: false }),
    );
  });
});

describe('the effective-dated rate', () => {
  it('selects the later version and a different rate at the later date', () => {
    const successor = pin.successor;
    if (successor === undefined) throw new Error('fixture.json states no successor');
    const committed = record(parseRestrictedJson(readText('successor.json')), 'successor.json');
    const input = toEvaluationInput(committed['input']);
    const env = toEvaluationEnv(committed['env']);
    const expected = record(committed['expectedReport'], 'successor.json $.expectedReport');
    const report = evaluate(readArtifact(successor.artifact), input, {
      ...env,
      lookup: new MemoryLookupStore(tables(pin)),
    });
    expect(canonicalizeRestricted(report)).toBe(canonicalizeRestricted(expected));
    expect(report.reportHash).toBe(expected['reportHash']);
    expect(report.status).toBe('PASS');
    expect(rule(report, 'r_rate')?.['value']).toEqual({
      minor: '21000',
      currency: 'AUD',
      scale: 2,
    });
    expect(minorOf(rule(report, 'r_fee')?.['value'])).toBe('63000');
    expect(lookups(report)).toContainEqual(
      expect.objectContaining({
        tableId: 't_rates',
        tableVersion: 2,
        asOfDate: '2026-08-01',
        matchedRowId: 'row_metro_priority_h2',
      }),
    );
  });

  it('keeps both publications in one catalog and one version per artifact', () => {
    const catalog = tables(pin);
    const early = catalog.find((table) => table.tableId === 't_rates' && table.tableVersion === 1);
    const later = catalog.find((table) => table.tableId === 't_rates' && table.tableVersion === 2);
    expect(early?.effectiveTo).toBe('2026-07-01');
    expect(later?.effectiveFrom).toBe('2026-07-01');
    const successor = pin.successor;
    if (successor === undefined) throw new Error('fixture.json states no successor');
    // Each artifact pins one version, and the pin is what a store is asked to serve.
    expect(resolveDatasetPins(readArtifact('artifact.json'), catalog)).toContainEqual(
      expect.objectContaining({ tableId: 't_rates', tableVersion: 1 }),
    );
    expect(resolveDatasetPins(readArtifact(successor.artifact), catalog)).toContainEqual(
      expect.objectContaining({ tableId: 't_rates', tableVersion: 2 }),
    );
    expect(
      resolveDatasetPins(
        readArtifact('artifact.json'),
        catalog.filter((table) => !(table.tableId === 't_rates' && table.tableVersion === 1)),
      ),
    ).toContainEqual({ tableId: 't_rates', reason: 'version_mismatch' });
  });
});

describe('the late-bound service domain', () => {
  /** The small map a host loader would hold; the key is the declared dependency's answer. */
  const SERVICES_BY_REGION: Readonly<Record<string, readonly string[]>> = {
    metro: ['boiler_service', 'heat_pump_service'],
    regional: ['solar_check'],
  };

  interface OptionRequest {
    readonly sourceId: string;
    readonly dependsOn: Readonly<Record<string, WireValue | undefined>>;
  }

  function loadOptions(request: OptionRequest): readonly OptionItem[] {
    if (request.sourceId !== 'services') return [];
    const region = request.dependsOn['f_region'];
    if (typeof region !== 'string') return [];
    return (SERVICES_BY_REGION[region] ?? []).map((code) => ({
      value: code,
      labelKey: `option.service.${code}`,
    }));
  }

  function serviceSource(): Extract<NonNullable<CompiledField['optionSource']>, { kind: 'host' }> {
    const field = readArtifact('artifact.json').fields.find(
      (candidate) => candidate.fieldId === 'f_service',
    );
    const source = field?.optionSource;
    if (source?.kind !== 'host') throw new Error('f_service does not declare a host option source');
    return source;
  }

  function engineFor(service: string) {
    const vector = readVector('vector.json');
    const source = serviceSource();
    const dependencies: Record<string, WireValue | undefined> = {};
    for (const fieldId of source.dependsOn ?? []) {
      const value = vector.input.values?.[fieldId];
      dependencies[fieldId] = isWireValue(value) ? value : undefined;
    }
    const domain = loadOptions({ sourceId: source.sourceId, dependsOn: dependencies });
    return createEngine(readArtifact('artifact.json'), {
      input: {
        values: { ...(vector.input.values ?? {}), f_service: service },
      },
      ports: {
        optionDomains: new Map([[fieldKey({ fieldId: 'f_service' }), domain]]),
      },
    });
  }

  it('declares the dependency the loader is keyed by', () => {
    expect(serviceSource()).toEqual({
      kind: 'host',
      sourceId: 'services',
      dependsOn: ['f_region'],
    });
    expect(SERVICES_BY_REGION['metro']).toContain('heat_pump_service');
    expect(SERVICES_BY_REGION['regional']).not.toContain('heat_pump_service');
  });

  it('accepts a selection the loaded domain offers', () => {
    expect(engineFor('heat_pump_service').getField('f_service').invalidValue).toBeUndefined();
  });

  it('reports a selection the loaded domain does not offer, without wiping it', () => {
    const field = engineFor('solar_check').getField('f_service');
    expect(field.invalidValue).toBe('solar_check');
    expect(field.value).toEqual({ kind: 'value', value: 'solar_check' });
  });
});
