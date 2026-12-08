import { beforeAll, describe, expect, it } from 'vitest';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import { metaschemaValidations } from '@azx-pbc/axiom-compiler/testing';
import { canonicalizeOwned, evaluate, evaluationBudget } from '@azx-pbc/axiom-runtime';
import {
  artifactBehaviourDerivations,
  restrictedCanonicalizations,
  wireValidations,
} from '@azx-pbc/axiom-runtime/testing';
import {
  CSV_DECLARATION,
  ENGINE_SCALE_EXPECTED,
  FORM_SCALE_EXPECTED,
  GROWTH_SHAPES,
  MAX_DATASET_ROWS,
  compiledFormScale,
  csvDataset,
  declaredRows,
  engineFieldsDocument,
  engineFieldsRecord,
  engineRowsDocument,
  engineRowsRecord,
  expectCompiled,
  flatScaleDocument,
  formScaleDocument,
  formScaleEnvironment,
  formScaleRecord,
  formScaleTable,
  jsonDataset,
  mountForm,
  plannedNodes,
  plannedVisits,
  reactScaleSchema,
} from './fixtures.js';

/**
 * The performance lane's machine-independent half.
 *
 * Every number here is a count, a digest or a byte length: the work this code does on any
 * machine, so a change that quietly multiplies it fails here rather than as a slower benchmark
 * somebody has to notice. The clocks live in `cliff.smoke.test.ts`, which `pnpm perf` runs
 * serially as a manual lane, and the distributions live in the `*.bench.ts` files `pnpm bench`
 * runs. Nothing in this file is a latency target.
 *
 * The counts are what make the design legible: two closed-metaschema walks per compile (one over
 * the authored document, one over the composed artifact), one behaviour derivation, one
 * canonicalisation per rule plus the artifact's own, one expression node per declared leaf, and
 * one canonical key text per CSV row. A change that copies a subtree per field, re-walks the
 * declarations per rule, or hashes the report per entry moves one of these.
 */

/** What one compile of the flat family is expected to walk, from the generator's own spelling. */
function expectedNodes(rules: number): number {
  const even = Math.ceil(rules / 2);
  const odd = Math.floor(rules / 2);
  // `f >= 0` is compare(path, literal) = 3 nodes; `f <= g + 1000` is compare(path, add) = 5.
  return even * 3 + odd * 5;
}

/** Measured 158, 156, 155 and 155 bytes per declared field-or-rule; 1.5 is slack, not a target. */
const BYTES_PER_UNIT_SPREAD = 1.5;

/** The artifact's JSON bytes grow with the document, never with its square. */
function bytesPerUnit(point: ScalePoint): number {
  return point.artifactBytes / (point.fields + point.rules);
}

/** The nine hundred and ninety-nine don't matter; the flat family's spelling does. */
function fieldId(index: number): string {
  return `f_${String(index).padStart(4, '0')}`;
}

interface PointCounters {
  readonly metaschemaValidations: number;
  readonly restrictedCanonicalisations: number;
  readonly behaviourDerivations: number;
}

interface ScalePoint {
  readonly label: string;
  readonly fields: number;
  readonly rules: number;
  readonly sourceBytes: number;
  readonly artifactBytes: number;
  readonly artifactFields: number;
  readonly artifactRules: number;
  readonly plannedNodes: number;
  readonly counters: PointCounters;
}

/** One shape compiled, and the counts that compile moved. */
function observePoint(
  label: string,
  document: Readonly<Record<string, unknown>>,
  options: Parameters<typeof compile>[1] = {},
): ScalePoint {
  const source = JSON.stringify(document);
  const artifact = expectCompiled(compile(source, options), label);
  const rules = artifact.rules ?? [];
  const validationsBefore = metaschemaValidations();
  const canonicalisationsBefore = restrictedCanonicalizations();
  const derivationsBefore = artifactBehaviourDerivations();
  expectCompiled(compile(source, options), label);
  return {
    label,
    fields: Array.isArray(document['fields']) ? document['fields'].length : 0,
    rules: Array.isArray(document['rules']) ? document['rules'].length : 0,
    sourceBytes: Buffer.byteLength(source, 'utf8'),
    artifactBytes: Buffer.byteLength(JSON.stringify(artifact), 'utf8'),
    artifactFields: artifact.fields.length,
    artifactRules: rules.length,
    plannedNodes: plannedNodes(rules),
    counters: {
      metaschemaValidations: metaschemaValidations() - validationsBefore,
      restrictedCanonicalisations: restrictedCanonicalizations() - canonicalisationsBefore,
      behaviourDerivations: artifactBehaviourDerivations() - derivationsBefore,
    },
  };
}

interface DiagnosticObservation {
  readonly label: string;
  readonly codes: readonly string[];
  readonly paths: readonly string[];
  /** Whether a second compile of the same source reported the identical list, in order. */
  readonly stable: boolean;
}

/**
 * One bad document per error stage, each stating `errors` defects of one kind.
 *
 * The structural document spells an unknown control `errors` times, so the metaschema walk has to
 * report every one; the expression document names an unknown field `errors` times, so the language
 * stage has to report every one. A document with both is refused after the structural walk,
 * because the semantic walkers cannot read a tree the closed contract has not admitted.
 */
function manyErrorDocument(
  errors: number,
  kind: 'structural' | 'expression',
): Readonly<Record<string, unknown>> {
  if (kind === 'structural') {
    return {
      schemaId: 'bench_compile_errors',
      schemaVersion: 1,
      exprVersion: 1,
      fields: Array.from({ length: errors }, (_unused, index) => ({
        fieldId: fieldId(index),
        primitive: 'decimal',
        control: 'bogus',
      })),
      messages: { 'validate.value': { en: 'The value is out of range.' } },
      rules: [],
    };
  }
  return {
    schemaId: 'bench_compile_errors',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: fieldId(0), primitive: 'decimal', control: 'decimal' }],
    messages: { 'validate.value': { en: 'The value is out of range.' } },
    rules: Array.from({ length: errors }, (_unused, index) => ({
      ruleId: `r_bad_${String(index).padStart(3, '0')}`,
      kind: 'validate',
      scope: 'field',
      fieldId: fieldId(0),
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'validate.value',
      expr: `f_absent_${String(index).padStart(3, '0')} >= 0`,
    })),
  };
}

function observeDiagnostics(
  label: string,
  document: Readonly<Record<string, unknown>>,
): DiagnosticObservation {
  const source = JSON.stringify(document);
  const first = compile(source);
  const second = compile(source);
  const codes = first.ok ? [] : first.diagnostics.map((diagnostic) => diagnostic.code);
  const paths = first.ok ? [] : first.diagnostics.map((diagnostic) => diagnostic.path);
  const secondCodes = second.ok ? [] : second.diagnostics.map((diagnostic) => diagnostic.code);
  const secondPaths = second.ok ? [] : second.diagnostics.map((diagnostic) => diagnostic.path);
  return {
    label,
    codes,
    paths,
    stable:
      codes.length === secondCodes.length &&
      codes.every((code, index) => code === secondCodes[index]) &&
      paths.every((path, index) => path === secondPaths[index]),
  };
}

interface StructureObservation {
  readonly growth: readonly ScalePoint[];
  readonly shape: ScalePoint;
  readonly determinism: {
    readonly compiles: number;
    readonly distinctArtifacts: number;
    readonly firstArtifactText: string;
  };
  readonly diagnostics: readonly DiagnosticObservation[];
  readonly bound: {
    readonly rows: number;
    readonly ok: true;
    readonly sha256: string;
    readonly canonicalisations: number;
  };
  readonly refused: {
    readonly rows: number;
    readonly ok: false;
    readonly codes: readonly string[];
    readonly firstDetail: string;
    readonly canonicalisations: number;
  };
  readonly refusedJson: {
    readonly rows: number;
    readonly ok: false;
    readonly codes: readonly string[];
    readonly firstPath: string;
    readonly firstDetail: string;
    readonly canonicalisations: number;
  };
}

/** Runs the compile structure workload once. No clock is read anywhere in it. */
function observeCompileStructure(): StructureObservation {
  const growth = GROWTH_SHAPES.map((shape) =>
    observePoint(
      `${String(shape.fields)} fields / ${String(shape.rules)} rules`,
      flatScaleDocument(shape.fields, shape.rules),
    ),
  );
  const table = compileDataset({ format: 'json', text: JSON.stringify(formScaleTable()) });
  if (!table.ok) throw new Error('the acceptance shape table did not compile');
  const shape = observePoint('500 fields / 300 rules (acceptance shape)', formScaleDocument(), {
    target: 'client',
    datasets: [table.dataset.declaration],
  });

  const deterministicSource = JSON.stringify(flatScaleDocument(200, 120));
  const artifacts = new Set<string>();
  for (let index = 0; index < 100; index += 1) {
    artifacts.add(JSON.stringify(expectCompiled(compile(deterministicSource), 'determinism')));
  }

  const boundCsv = csvDataset(MAX_DATASET_ROWS);
  const bound = compileDataset({
    format: 'csv',
    text: boundCsv,
    declaration: CSV_DECLARATION,
  });
  if (!bound.ok) throw new Error('the row-bound table did not compile');
  const canonicalisationsBefore = restrictedCanonicalizations();
  compileDataset({
    format: 'csv',
    text: boundCsv,
    declaration: CSV_DECLARATION,
  });
  const canonicalisations = restrictedCanonicalizations() - canonicalisationsBefore;

  const refusedCanonicalisationsBefore = restrictedCanonicalizations();
  const refused = compileDataset({
    format: 'csv',
    text: csvDataset(100_000),
    declaration: CSV_DECLARATION,
  });
  const refusedCanonicalisations = restrictedCanonicalizations() - refusedCanonicalisationsBefore;

  const refusedJsonCanonicalisationsBefore = restrictedCanonicalizations();
  const refusedJson = compileDataset({
    format: 'json',
    text: jsonDataset(100_000),
  });
  const refusedJsonCanonicalisations =
    restrictedCanonicalizations() - refusedJsonCanonicalisationsBefore;

  return {
    growth,
    shape,
    determinism: {
      compiles: 100,
      distinctArtifacts: artifacts.size,
      firstArtifactText: [...artifacts][0] ?? '',
    },
    diagnostics: [
      observeDiagnostics('50 structural errors', manyErrorDocument(50, 'structural')),
      observeDiagnostics('50 expression errors', manyErrorDocument(50, 'expression')),
    ],
    bound: {
      rows: MAX_DATASET_ROWS,
      ok: true,
      sha256: bound.dataset.declaration.sha256,
      canonicalisations,
    },
    refused: {
      rows: 100_000,
      ok: false,
      codes: refused.ok ? [] : refused.diagnostics.map((diagnostic) => diagnostic.code),
      firstDetail: refused.ok ? '' : (refused.diagnostics[0]?.detail ?? ''),
      canonicalisations: refusedCanonicalisations,
    },
    refusedJson: {
      rows: 100_000,
      ok: false,
      codes: refusedJson.ok ? [] : refusedJson.diagnostics.map((diagnostic) => diagnostic.code),
      firstPath: refusedJson.ok ? '' : (refusedJson.diagnostics[0]?.path ?? ''),
      firstDetail: refusedJson.ok ? '' : (refusedJson.diagnostics[0]?.detail ?? ''),
      canonicalisations: refusedJsonCanonicalisations,
    },
  };
}

/** 35 declared rows, so `evaluationBudget` is at its one-million-node floor per rule. */
const DECLARED_ROWS = 35;

/** Every scalar plus the two arrays' members, counted twice: one read and one re-read. */
const VALIDATION_CEILING = 2 * (500 + 20 * 3 + 15 * 3);

/** The lookup's memo and provenance tokens; the report body itself is not copied. */
const CANONICALISATION_CEILING = 8;

/** Measured 3,763; 5,000 leaves room for a deliberate document change and no runaway. */
const PLANNED_VISITS_CEILING = 5_000;

let compileStructure: StructureObservation | undefined;
let formStructure: FormStructure | undefined;
let engineStructure: EngineStructure | undefined;

beforeAll(() => {
  compileStructure = observeCompileStructure();
  formStructure = observeFormStructure();
  engineStructure = observeEngineStructure();
}, 600_000);

function compileObserved(): StructureObservation {
  if (compileStructure === undefined) throw new Error('the compile structure did not run');
  return compileStructure;
}

/** The point with the given label, which the growth table must carry. */
function pointOf(shape: string): ScalePoint {
  const point = compileObserved().growth.find((entry) => entry.label.startsWith(shape));
  if (point === undefined) throw new Error(`the growth table has no ${shape} point`);
  return point;
}

interface FormStructure {
  readonly fields: number;
  readonly rules: number;
  readonly decisions: number;
  readonly unknown: number;
  readonly diagnostics: readonly string[];
  readonly reportBytes: number;
  readonly flatRuleEntries: number;
  readonly budget: ReturnType<typeof evaluationBudget>;
  readonly plannedVisits: { readonly total: number; readonly maxRule: number };
  readonly counters: { readonly validations: number; readonly canonicalisations: number };
}

function observeFormStructure(): FormStructure {
  const compiled = compiledFormScale();
  const record = formScaleRecord();
  const environment = formScaleEnvironment();
  const rules = compiled.rules ?? [];
  const report = evaluate(compiled, record, environment);
  const validationsBefore = wireValidations();
  const canonicalisationsBefore = restrictedCanonicalizations();
  evaluate(compiled, record, environment);
  // Read the counters before the next compile: a compile canonicalises once per rule, and that
  // work belongs to the compile's own counters, not to "what one evaluation read".
  const counters = {
    validations: wireValidations() - validationsBefore,
    canonicalisations: restrictedCanonicalizations() - canonicalisationsBefore,
  };
  const flat = expectCompiled(
    compile(JSON.stringify(flatScaleDocument(500, 300)), { target: 'client' }),
    'the flat control',
  );
  return {
    fields: compiled.fields.length,
    rules: rules.length,
    decisions: report.rules.length,
    unknown: report.rules.filter((entry) => entry.status === 'UNKNOWN').length,
    diagnostics: report.diagnostics.map((diagnostic) => diagnostic.code),
    reportBytes: Buffer.byteLength(canonicalizeOwned(report), 'utf8'),
    flatRuleEntries: evaluate(flat, engineFieldsRecord(500), {}).rules.length,
    budget: evaluationBudget(declaredRows(record), rules.length),
    plannedVisits: plannedVisits(compiled, record),
    counters,
  };
}

function formObserved(): FormStructure {
  if (formStructure === undefined) throw new Error('the form structure did not run');
  return formStructure;
}

interface EngineStructure {
  readonly rows: number;
  readonly rowRules: number;
  readonly rowDecisions: number;
  readonly fields: number;
  readonly rules: number;
  readonly fieldDecisions: number;
}

function observeEngineStructure(): EngineStructure {
  const rows = expectCompiled(compile(JSON.stringify(engineRowsDocument())), 'the row document');
  const rowReport = evaluate(rows, engineRowsRecord(ENGINE_SCALE_EXPECTED.rows), {});
  const fields = expectCompiled(
    compile(
      JSON.stringify(
        engineFieldsDocument(ENGINE_SCALE_EXPECTED.fields, ENGINE_SCALE_EXPECTED.rules),
      ),
    ),
    'the wide document',
  );
  const fieldReport = evaluate(fields, engineFieldsRecord(ENGINE_SCALE_EXPECTED.fields), {});
  return {
    rows: ENGINE_SCALE_EXPECTED.rows,
    rowRules: rows.rules?.length ?? 0,
    rowDecisions: rowReport.rules.length,
    fields: fields.fields.length,
    rules: fields.rules?.length ?? 0,
    fieldDecisions: fieldReport.rules.length,
  };
}

function engineObserved(): EngineStructure {
  if (engineStructure === undefined) throw new Error('the engine structure did not run');
  return engineStructure;
}

describe('the compile path at scale', { timeout: 600_000 }, () => {
  it('compiles every declared size into an artifact of exactly those declarations', () => {
    const observed = compileObserved();
    expect(observed.growth.map((point) => [point.fields, point.rules])).toEqual(
      GROWTH_SHAPES.map((shape) => [shape.fields, shape.rules]),
    );
    for (const point of [...observed.growth, observed.shape]) {
      expect(point.artifactFields, point.label).toBe(point.fields);
      expect(point.artifactRules, point.label).toBe(point.rules);
      expect(point.artifactBytes, point.label).toBeGreaterThan(point.sourceBytes);
    }
    expect(observed.shape.fields).toBe(500);
    expect(observed.shape.rules).toBe(300);
  });

  it('grows linearly in the document, not in its square', () => {
    const units = [...compileObserved().growth, compileObserved().shape].map(bytesPerUnit);
    const spread = Math.max(...units) / Math.min(...units);
    // 158, 156, 155, 155 bytes per declared field-or-rule at 50/30 through 1,000/600. A quadratic
    // path would put the largest shape's ratio far outside this band.
    expect(
      spread,
      `artifact bytes per declared field-or-rule range ${Math.min(...units).toFixed(0)}–` +
        `${Math.max(...units).toFixed(0)} across ${String(units.length)} shapes (ratio ` +
        `${spread.toFixed(2)} over a ${String(BYTES_PER_UNIT_SPREAD)} ceiling)`,
    ).toBeLessThanOrEqual(BYTES_PER_UNIT_SPREAD);
  });

  it('emits exactly the expression nodes the document declares', () => {
    // A machine-independent node budget: a compiler change that copied a subtree per field, or
    // re-emitted a rule's expression under each scope, would move these counts on any hardware.
    for (const point of compileObserved().growth) {
      expect(point.plannedNodes, point.label).toBe(expectedNodes(point.rules));
    }
    expect(pointOf('50 fields').plannedNodes).toBe(120);
    expect(pointOf('500 fields').plannedNodes).toBe(1_200);
    expect(pointOf('1000 fields').plannedNodes).toBe(2_400);
  });

  it('runs the closed metaschema twice per compile and hashes once per rule', () => {
    // The authored document is walked once and the composed artifact once; the behaviour identity
    // is derived once and hashes each rule once plus the artifact around them. A second
    // derivation, a per-field hash, or a third walk is a number here rather than a slower run.
    for (const point of [...compileObserved().growth, compileObserved().shape]) {
      expect(point.counters.metaschemaValidations, point.label).toBe(2);
      expect(point.counters.behaviourDerivations, point.label).toBe(1);
      expect(point.counters.restrictedCanonicalisations, point.label).toBe(point.rules + 1);
    }
  });

  it('compiles the same document to byte-identical artifacts every time', () => {
    const determinism = compileObserved().determinism;
    expect(determinism.compiles).toBe(100);
    expect(
      determinism.distinctArtifacts,
      `${String(determinism.distinctArtifacts)} distinct artifacts from ` +
        `${String(determinism.compiles)} compiles of one source`,
    ).toBe(1);
    expect(determinism.firstArtifactText).toContain('"schemaId":"bench_compile_flat"');
  });

  it('reports every authored error in one pass, in document order, stably', () => {
    const [structural, expression] = compileObserved().diagnostics;
    if (structural === undefined || expression === undefined) {
      throw new Error('the diagnostic observations are missing');
    }
    // Fifty defects of one kind produce fifty diagnostics, not the first: the metaschema walk runs
    // exhaustively and the language stage reports per rule.
    expect(structural.label).toBe('50 structural errors');
    expect(structural.codes.length).toBe(50);
    expect(new Set(structural.codes)).toEqual(new Set(['SCHEMA_INVALID']));
    expect(structural.paths[0]).toBe('$.fields[0].control');
    expect(structural.paths.at(-1)).toBe('$.fields[49].control');
    expect(structural.stable, 'a second compile reported another list').toBe(true);

    expect(expression.label).toBe('50 expression errors');
    expect(expression.codes.length).toBe(50);
    expect(new Set(expression.codes)).toEqual(new Set(['UNKNOWN_IDENTIFIER']));
    expect(expression.paths[0]).toBe('$.rules[0].expr');
    expect(expression.paths.at(-1)).toBe('$.rules[49].expr');
    expect(expression.stable).toBe(true);
  });

  it('refuses oversized CSV and JSON datasets at the declared row bound without walking their rows', () => {
    const { bound, refused, refusedJson } = compileObserved();
    expect(bound.rows).toBe(MAX_DATASET_ROWS);
    expect(bound.ok).toBe(true);
    expect(bound.sha256).toMatch(/^[0-9a-f]{64}$/);
    // The pinned digest and one canonical key text per row: a second digest or a per-cell
    // canonicalisation would be a larger number.
    expect(
      bound.canonicalisations,
      `${String(bound.canonicalisations)} restricted canonicalisations for ${String(bound.rows)} rows over a ${String(bound.rows + 3)} ceiling`,
    ).toBeLessThanOrEqual(bound.rows + 3);

    expect(refused.rows).toBe(100_000);
    expect(refused.ok).toBe(false);
    expect(refused.codes).toEqual(['CSV_BOUNDS']);
    expect(refused.firstDetail).toContain(`row ${String(MAX_DATASET_ROWS + 1)}`);
    // The refusal is found by the capped parse, before any row is keyed: a walk over the file's
    // 100,000 rows would be 100,000 canonicalisations, not the one discarded declaration pin.
    expect(
      refused.canonicalisations,
      `${String(refused.canonicalisations)} restricted canonicalisations for a refused 100,000-row CSV file`,
    ).toBeLessThanOrEqual(2);

    expect(refusedJson.rows).toBe(100_000);
    expect(refusedJson.ok).toBe(false);
    expect(refusedJson.codes).toEqual(['DATASET_BOUNDS']);
    expect(refusedJson.firstPath).toBe(`$.rows[${String(MAX_DATASET_ROWS)}]`);
    expect(refusedJson.firstDetail).toContain(`row ${String(MAX_DATASET_ROWS + 1)}`);
    expect(
      refusedJson.canonicalisations,
      `${String(refusedJson.canonicalisations)} restricted canonicalisations for a refused 100,000-row JSON file`,
    ).toBe(0);
  });
});

describe('the 500-field / 300-rule acceptance shape', { timeout: 600_000 }, () => {
  it('compiles the declared shape and produces the declared decisions', () => {
    const shape = formObserved();
    expect(shape.fields).toBe(FORM_SCALE_EXPECTED.fields);
    expect(shape.rules).toBe(FORM_SCALE_EXPECTED.rules);
    // 280 whole-form decisions plus 10 item rules × 20 rows and 10 × 15 rows.
    expect(shape.decisions).toBe(FORM_SCALE_EXPECTED.decisions);
    expect(shape.unknown).toBe(0);
    expect(shape.diagnostics).toEqual([]);
    expect(shape.flatRuleEntries).toBe(300);
    expect(shape.reportBytes).toBeGreaterThan(200_000);
  });

  it('stays inside the node budget the artifact publishes', () => {
    const shape = formObserved();
    // The published formula at 35 declared rows: the per-rule floor, 300 rules capped by the
    // 128,000,000-node pass ceiling, and the 10,000-element comprehension floor.
    expect(shape.budget.perRule).toBe(1_000_000);
    expect(shape.budget.total).toBe(128_000_000);
    expect(shape.budget.elements).toBe(10_000);
    expect(shape.budget.elements).toBeGreaterThan(DECLARED_ROWS);

    // A structural count, so it is the same on every machine. The largest single rule is an
    // item rule: 7 nodes over 20 rows = 140.
    expect(shape.plannedVisits.maxRule).toBeLessThanOrEqual(shape.budget.perRule);
    expect(shape.plannedVisits.total).toBeLessThanOrEqual(shape.budget.total);
    expect(shape.plannedVisits.total).toBeLessThanOrEqual(PLANNED_VISITS_CEILING);
  });

  it('reads the submitted values once, not once per rule', () => {
    const shape = formObserved();
    // 412 values are read: the rules address a subset of the 500 scalars, and each array is
    // validated once for the pass. Re-validating per rule would be 300 × 500, far past this.
    expect(
      shape.counters.validations,
      `${String(shape.counters.validations)} wire validations over a ` +
        `${String(VALIDATION_CEILING)} ceiling`,
    ).toBeLessThanOrEqual(VALIDATION_CEILING);
    // The four are the decision-table lookup's memo and provenance tokens. The seal hashes the
    // engine's own body through the trusted entry, so a defensive copy of the whole report
    // would be a much larger number and fails here.
    expect(
      shape.counters.canonicalisations,
      `${String(shape.counters.canonicalisations)} restricted canonicalisations over a ` +
        `${String(CANONICALISATION_CEILING)} ceiling`,
    ).toBeLessThanOrEqual(CANONICALISATION_CEILING);
  });
});

describe('the engine at scale', { timeout: 600_000 }, () => {
  it('evaluates one aggregate over 100,000 rows and produces one decision', () => {
    const measured = engineObserved();
    expect(measured.rows).toBe(ENGINE_SCALE_EXPECTED.rows);
    expect(measured.rowRules).toBe(ENGINE_SCALE_EXPECTED.rowRules);
    expect(measured.rowDecisions).toBe(ENGINE_SCALE_EXPECTED.rowDecisions);
  });

  it('evaluates a 1,000-field document with 300 rules and produces 300 decisions', () => {
    const measured = engineObserved();
    expect(measured.fields).toBe(ENGINE_SCALE_EXPECTED.fields);
    expect(measured.rules).toBe(ENGINE_SCALE_EXPECTED.rules);
    expect(measured.fieldDecisions).toBe(ENGINE_SCALE_EXPECTED.fieldDecisions);
  });
});

describe('the 500-control React form', { timeout: 600_000 }, () => {
  it('mounts every scalar control', () => {
    const html = mountForm(500);
    expect(html.match(/<input/gu)?.length).toBe(500);
    expect(html.match(/data-binding=/gu)?.length).toBe(500);
    expect(reactScaleSchema(500).fields).toHaveLength(500);
  });
});
