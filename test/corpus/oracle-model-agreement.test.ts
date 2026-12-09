import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { canonicalizeRestricted, evaluate, readArtifact } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * Where the independent oracle and the normative clauses must agree.
 *
 * `spec/corpus/tools/compute_golden_hash.py` is the second implementation the golden claim
 * rests on, so an entry the manifest records as `hand` rather than `python` is a report no
 * clause was independently held against. An earlier audit found five vectors recorded with
 * the reason "the oracle computes a different report for this vector", which was not a
 * modelling limit but a disagreement: the oracle derived a report, and it was not the committed
 * one.
 *
 * Both directions are asserted. The engine's answer is checked first, so a case below reads
 * "the code follows the clause and the oracle does not" rather than "two answers differ".
 */

const repoRoot = path.resolve(import.meta.dirname, '../..');
const oraclePath = path.join(repoRoot, 'spec/corpus/tools/compute_golden_hash.py');

/**
 * A hang guard for the corpus copy and the Python oracle, never a latency budget.
 *
 * `spawnSync` blocks the worker's event loop, so the child carries the same guard as the case.
 */
const HANG_GUARD_MS = 60_000;
vi.setConfig({ testTimeout: HANG_GUARD_MS });

const SLIDER_ARTIFACT = 'spec/corpus/business-process/slider-range/artifact.json';
const SLIDER_VECTOR = 'spec/corpus/business-process/slider-range/vector.json';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readObject(relative: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(readFileSync(path.join(repoRoot, relative), 'utf8'));
  if (!isRecord(parsed)) throw new Error(`${relative} is not a JSON object`);
  return parsed;
}

/** A compiled artifact, admitted by the runtime's own boundary reader rather than cast. */
function admitArtifact(candidate: unknown, where: string): CompiledSchema {
  const admission = readArtifact(candidate);
  if (!admission.ok)
    throw new Error(`${where}: the artifact was refused: ${admission.refusal.detail}`);
  return admission.artifact;
}

/** The compiled artifact a fixture holds. */
function asArtifact(relative: string): CompiledSchema {
  return admitArtifact(readObject(relative), relative);
}

/** The report a vector commits, which the engine and the oracle are both held to. */
function committedReport(relative: string): Record<string, unknown> {
  const report = readObject(relative)['expectedReport'];
  if (!isRecord(report)) throw new Error(`${relative} carries no expectedReport`);
  return report;
}

/** The report the oracle derives for one vector, refusing a run it could not finish. */
function oracleReport(relative: string): Record<string, unknown> {
  const run = spawnSync('python3', [oraclePath, '--emit', path.join(repoRoot, relative)], {
    encoding: 'utf8',
    cwd: repoRoot,
    timeout: HANG_GUARD_MS,
  });
  if (run.error !== undefined) throw run.error;
  if (run.status !== 0) {
    throw new Error(`${relative}: the oracle could not derive it: ${run.stderr}`);
  }
  const parsed: unknown = JSON.parse(run.stdout);
  if (!isRecord(parsed)) throw new Error(`${relative}: the oracle printed no report object`);
  return parsed;
}

describe('what behaviorHash excludes', () => {
  it('the engine keeps a slider bound out of behaviorHash, as MODEL-2.1.16 states', () => {
    // `spec/semantics/model-v1.md` `[MODEL-2.1.16]`: the bounds "are presentation hints and not
    // a second decision ... and `behaviorHash` excludes the two members, so an artifact that
    // paints a range and one that does not still share a behaviour identity for the same rule."
    const artifact = asArtifact(SLIDER_ARTIFACT);
    const before = evaluate(artifact, { values: {} }, {}).behaviorHash;
    const widened = structuredClone(readObject(SLIDER_ARTIFACT));
    const fields = widened['fields'];
    if (!Array.isArray(fields)) throw new Error(`${SLIDER_ARTIFACT} declares no fields`);
    let moved = false;
    for (const field of fields) {
      if (!isRecord(field) || field['fieldId'] !== 'f_weight') continue;
      field['maximum'] = '50';
      moved = true;
    }
    expect(moved, 'the fixture declares the bounded slider this case moves').toBe(true);
    const after = evaluate(
      admitArtifact(widened, SLIDER_ARTIFACT),
      { values: {} },
      {},
    ).behaviorHash;
    expect(after).toBe(before);
  });

  it('the oracle derives the committed report of an artifact that declares bounds', () => {
    // The same artifact, through the second implementation. A `hand` provenance hides this:
    // the manifest reason says only that the two reports differ.
    const committed = committedReport(SLIDER_VECTOR);
    const derived = oracleReport(SLIDER_VECTOR);
    expect(derived['behaviorHash']).toBe(committed['behaviorHash']);
    expect(derived['reportHash']).toBe(committed['reportHash']);
  });

  it('projects presentation by declaration site, not by a message argument’s name', () => {
    // CANON-3.1.2 excludes a rule's note but keeps a gate item's params opaque. `titleKey` is
    // presentation on the artifact and behaviour as this message argument's name.
    const document = {
      schemaId: 'oracle_declaration_site_hash',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      primaryGateId: 'r_gate',
      fields: [{ fieldId: 'f_text', primitive: 'string', control: 'text' }],
      rules: [
        {
          ruleId: 'r_gate',
          kind: 'gate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.check',
          params: { titleKey: 'f_text' },
          note: 'Authoring documentation, not behaviour.',
          expr: 'true',
          gate: {
            hard: true,
            items: [
              {
                itemId: 'i_text',
                expr: 'true',
                messageKey: 'm.check',
                params: { titleKey: 'f_text' },
              },
            ],
          },
        },
      ],
      messages: { 'm.check': { en: 'Check {titleKey}.' } },
    };
    const derived = engineAndOracle(document, { f_text: 'shown' }, 'declaration-site');
    expect(ruleStatuses(derived.engine).get('r_gate')).toBe('PASS');
    expectOracleMatchesEngine(derived);
  });
});

/**
 * The value shapes a model clause defines and the oracle refuses.
 *
 * Each entry was recorded as `hand` with the reason "the oracle computes a different report for
 * this vector": the oracle assembled a report, and the clause-legal input carried a shape its
 * model had no arm for, so it answered `ENGINE_ERROR` instead.
 */
const SHAPE_GAPS: readonly { readonly vector: string; readonly clause: string }[] = [
  {
    // `[MODEL-2.1.25]`: "The intrinsic members are the six names above, each a `string`".
    vector: 'spec/corpus/business-process/address-capture/vector.json',
    clause: 'MODEL-2.1.25',
  },
  {
    // `[MODEL-2.1.26]`: "The intrinsic members are `latitude`, `longitude` and `accuracy`".
    vector: 'spec/corpus/business-process/coordinate-capture/vector.json',
    clause: 'MODEL-2.1.26',
  },
  {
    // `[MODEL-2.1.21]`: "`sum`, `sum`, `min` and `max` fold a list of one unit."
    vector: 'spec/corpus/business-process/quantity-measures/vector.json',
    clause: 'MODEL-2.1.21',
  },
  {
    // `[EXPR-13.1.5]`: "`minutes_between` also accepts two `time` values (`MODEL-2.1.23`)".
    vector: 'spec/corpus/business-process/time-window/vector.json',
    clause: 'EXPR-13.1.5',
  },
];

describe('the shapes a model clause admits', () => {
  it.each(SHAPE_GAPS)('the oracle derives $vector', ({ vector, clause }) => {
    const committed = committedReport(vector);
    let derived: Record<string, unknown> | undefined;
    try {
      derived = oracleReport(vector);
    } catch (error) {
      throw new Error(
        `${vector}: a record ${clause} admits, refused by the oracle: ${String(error)}`,
      );
    }
    expect(derived['reportHash'], `${vector} (${clause})`).toBe(committed['reportHash']);
  });
});

/**
 * The arithmetic shapes two clauses define, which no committed vector reaches.
 *
 * `money * number` and `money / number` are money (`[EXPR-11.1.14]`, `[EXPR-12.1.8]`), and the
 * corpus's own documents never write them: every fixture converts with `money_minor` first,
 * multiplies decimal text and converts back, so the model gap below is invisible to a search of
 * `spec/corpus`. `%` and `//` are the integer floor pair over "every integer pair" (`EXPR-11.1.7`),
 * and the committed remainder vectors all pass a field or a literal, never a computed operand.
 */
const ARITHMETIC_DOCUMENT = {
  schemaId: 'oracle_arithmetic_shapes',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [{ fieldId: 'f_count', primitive: 'integer', control: 'integer' }],
  rules: [
    {
      ruleId: 'r_control',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: '7 % 3 == 1',
    },
    {
      // `[EXPR-11.1.14]`: "`money × number` and `number × money` are money".
      ruleId: 'r_money_scaled',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: 'money_minor(money_from_minor(decimal "100", "AUD", 2, "half_up") * 2) == decimal "200"',
    },
    {
      ruleId: 'r_money_scaled_reverse',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: 'money_minor(2 * money_from_minor(decimal "100", "AUD", 2, "half_up")) == decimal "200"',
    },
    {
      // Multiplication is variadic in the grammar; a measured operand still scales exactly once
      // per factor rather than making the compiled n-ary node an oracle refusal.
      ruleId: 'r_money_scaled_variadic',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: 'money_minor(money_from_minor(decimal "100", "AUD", 2, "half_up") * 2 * 3) == decimal "600"',
    },
    {
      // Half a minor unit rounds away from zero exactly once.
      ruleId: 'r_money_divided',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: 'money_minor(money_from_minor(decimal "2", "AUD", 2, "half_up") / 4) == decimal "1"',
    },
    {
      // `[EXPR-11.1.7]`: the identity holds "for every integer pair, negative operands included",
      // and the left operand here is a computed value rather than a field or a literal.
      ruleId: 'r_computed_remainder',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: '(f_count - 4) % 3 == 0',
    },
    {
      ruleId: 'r_computed_floor',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: '(f_count - 4) // 3 == 1',
    },
    {
      ruleId: 'r_computed_divisor',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: '7 % (f_count - 10) == -2',
    },
  ],
  messages: { 'm.check': { en: 'Check.' } },
};

/**
 * The measured shapes the clauses define, which no committed vector reaches.
 *
 * `number × measured`, `measured ÷ number`, one measured domain added to itself and a number of
 * minutes biasing a clock reading are one matrix in `[EXPR-11.1.14]`, `[EXPR-12.1.8]`,
 * `[MODEL-2.1.21]`, `[MODEL-2.1.24]` and `[MODEL-2.1.23]`. Two measured values divided answer the
 * bare ratio, and a closed-record member is read through the same path for every primitive, so the
 * media type below is the general case of the `address` and `coordinate` reads.
 */
const MEASURED_DOCUMENT = {
  schemaId: 'oracle_measured_shapes',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [
    { fieldId: 'f_measure', primitive: 'quantity', control: 'quantity', units: ['sqm'], scale: 2 },
    { fieldId: 'f_doubled', primitive: 'quantity', control: 'quantity', units: ['sqm'], scale: 2 },
    { fieldId: 'f_tripled', primitive: 'quantity', control: 'quantity', units: ['sqm'], scale: 2 },
    { fieldId: 'f_halved', primitive: 'quantity', control: 'quantity', units: ['sqm'], scale: 2 },
    {
      fieldId: 'f_waits',
      primitive: 'array',
      control: 'multiselect',
      items: { primitive: 'duration', unit: 'minutes' },
      rowKey: { mode: 'assigned' },
    },
    { fieldId: 'f_total_wait', primitive: 'duration', control: 'duration', unit: 'minutes' },
    { fieldId: 'f_photo', primitive: 'media_ref', control: 'media_capture' },
    { fieldId: 'f_open', primitive: 'time', control: 'time' },
    { fieldId: 'f_close', primitive: 'time', control: 'time' },
    { fieldId: 'f_shifted', primitive: 'time', control: 'time' },
  ],
  rules: [
    {
      // `[EXPR-11.1.14]`: a unit-less number scales a measured value and the unit travels.
      ruleId: 'r_quantity_scaled',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: 'f_doubled == f_measure * 2',
    },
    {
      ruleId: 'r_quantity_scaled_reverse',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: 'f_doubled == 2 * f_measure',
    },
    {
      ruleId: 'r_quantity_quotient',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: 'f_halved == f_measure / 2',
    },
    {
      // `[MODEL-2.1.21]`: `+` adds quantities of one unit with exact decimal arithmetic.
      ruleId: 'r_quantity_sum',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: 'f_measure + f_doubled == f_tripled',
    },
    {
      ruleId: 'r_quantity_sum_variadic',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: 'f_measure + f_measure + f_measure == f_tripled',
    },
    {
      ruleId: 'r_quantity_difference',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: 'f_doubled - f_measure == f_measure',
    },
    {
      // `[EXPR-11.1.14]`: two measured values of one unit divide into a plain ratio.
      ruleId: 'r_quantity_ratio',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: 'f_doubled / f_measure == decimal "2"',
    },
    {
      // `[MODEL-2.1.24]`: `sum` folds a duration list of one unit.
      ruleId: 'r_duration_total',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: 'sum(f_waits) == f_total_wait',
    },
    {
      // `[EXPR-11.1.14]`, `[MODEL-2.1.24]`: scaling a duration answers whole units, and dividing
      // two of one unit answers the bare ratio.
      ruleId: 'r_duration_scaled',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: 'duration_minutes(f_total_wait * 2) == 30',
    },
    {
      ruleId: 'r_duration_scaled_reverse',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: 'duration_minutes(2 * f_total_wait) == 30',
    },
    {
      ruleId: 'r_duration_quotient',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: 'duration_minutes(f_total_wait / 2) == 8',
    },
    {
      ruleId: 'r_duration_ratio',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: 'f_total_wait / f_total_wait == decimal "1"',
    },
    {
      // `MODEL-2.1.20`: a `media_ref`'s members are intrinsic, not declared fields.
      ruleId: 'r_media_mime',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: 'f_photo.mime == "image/png"',
    },
    {
      // Nested intrinsic members are not declared fields either: only f_photo belongs in the
      // report's access projection, not the geo record's lat member.
      ruleId: 'r_media_geo',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.check',
      expr: 'f_photo.geo.lat == decimal "51.5"',
    },
    {
      // `[MODEL-2.1.23]`: `add_minutes` advances a time inside the day, so 23:30 plus an hour is
      // 00:30 rather than a refusal that read the clock reading as an instant.
      ruleId: 'r_time_shift',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_shifted',
      evaluateOn: 'client',
      expr: 'add_minutes(f_open, 60)',
    },
  ],
  messages: { 'm.check': { en: 'Check.' } },
};

const MEASURED_INPUT = {
  f_measure: { value: '6', unit: 'sqm' },
  f_doubled: { value: '12', unit: 'sqm' },
  f_tripled: { value: '18', unit: 'sqm' },
  f_halved: { value: '3', unit: 'sqm' },
  f_waits: [
    { amount: 8, unit: 'minutes' },
    { amount: 7, unit: 'minutes' },
  ],
  f_total_wait: { amount: 15, unit: 'minutes' },
  f_photo: {
    id: 'm_1',
    sha256: '0'.repeat(64),
    mime: 'image/png',
    byteSize: 12,
    tags: [],
    status: 'stored',
    geo: { lat: '51.5', lon: '-0.1', accuracyM: '5' },
  },
  f_open: '23:30',
  f_close: '00:30',
};

/** Every rule's outcome, from a report the caller has already narrowed to an object. */
function ruleStatuses(report: unknown): ReadonlyMap<string, string> {
  const statuses = new Map<string, string>();
  if (!isRecord(report)) return statuses;
  const rules = report['rules'];
  if (!Array.isArray(rules)) return statuses;
  for (const rule of rules) {
    if (!isRecord(rule)) continue;
    const ruleId = rule['ruleId'];
    const status = rule['status'];
    if (typeof ruleId === 'string' && typeof status === 'string') statuses.set(ruleId, status);
  }
  return statuses;
}

/**
 * One authored document and input, evaluated by the engine and derived by the oracle.
 *
 * The test vector is written into a copy of `spec/` and never into this tree: the manifest gate
 * and the parity suite both discover every vector file under `spec/corpus`, so a vector written
 * here would fail another lane's case while it existed.
 */
function engineAndOracle(
  document: unknown,
  values: Readonly<Record<string, unknown>>,
  vectorId: string,
  extraInput: Readonly<Record<string, unknown>> = {},
): { readonly engine: unknown; readonly oracle: unknown } {
  const scratchRoot = mkdtempSync(path.join(tmpdir(), 'axiom-oracle-shapes-'));
  try {
    cpSync(path.join(repoRoot, 'spec'), path.join(scratchRoot, 'spec'), { recursive: true });
    const vectorDir = path.join(scratchRoot, 'spec', 'corpus', `case-${vectorId}`);
    mkdirSync(vectorDir, { recursive: true });
    const compiled = compile(JSON.stringify(document), { producerVersion: null });
    if (!compiled.ok) {
      throw new Error(
        `the test document does not compile: ${JSON.stringify(compiled.diagnostics)}`,
      );
    }
    const input = { ...extraInput, values };
    const report = evaluate(compiled.schema, input, {});
    writeFileSync(
      path.join(vectorDir, 'artifact.json'),
      `${JSON.stringify(compiled.schema, null, 2)}\n`,
      'utf8',
    );
    writeFileSync(
      path.join(vectorDir, 'vector.json'),
      `${JSON.stringify(
        { vectorId, schema: 'artifact.json', input, env: {}, expectedReport: report },
        null,
        2,
      )}\n`,
      'utf8',
    );
    const run = spawnSync(
      'python3',
      [
        path.join(scratchRoot, 'spec', 'corpus', 'tools', 'compute_golden_hash.py'),
        '--emit',
        path.join(vectorDir, 'vector.json'),
      ],
      { encoding: 'utf8', cwd: scratchRoot, timeout: HANG_GUARD_MS },
    );
    if (run.error !== undefined) throw run.error;
    if (run.status !== 0) throw new Error(`the oracle refused the vector: ${run.stderr}`);
    return { engine: report, oracle: JSON.parse(run.stdout) };
  } finally {
    rmSync(scratchRoot, { recursive: true, force: true });
  }
}

/** One vector's whole report, derived twice: the seal covers every value a rule produced. */
function expectOracleMatchesEngine(derived: {
  readonly engine: unknown;
  readonly oracle: unknown;
}): void {
  expect(canonicalizeRestricted(derived.oracle)).toBe(canonicalizeRestricted(derived.engine));
}

describe('the emptiness of a composed record', () => {
  it.each([
    { state: 'omitted', values: {} },
    { state: 'null', values: { f_record: null } },
  ])(
    'does not call a $state record empty when a computed member makes it present',
    ({ values }) => {
      // EXPR-7.2.3 answers a path from presence metadata as well as its value. A writer that
      // composes a member makes the omitted container present, so the container is not empty.
      const document = {
        schemaId: 'oracle_composed_empty',
        schemaVersion: 1,
        exprVersion: 1,
        locales: ['en'],
        defaultLocale: 'en',
        fields: [
          {
            fieldId: 'f_record',
            primitive: 'record',
            fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
          },
        ],
        rules: [
          {
            ruleId: 'r_note',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_note',
            evaluateOn: 'client',
            expr: '"kept"',
          },
          {
            ruleId: 'r_record',
            kind: 'validate',
            scope: 'record',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm.check',
            expr: 'not empty(f_record)',
          },
        ],
        messages: { 'm.check': { en: 'Check.' } },
      };
      const derived = engineAndOracle(document, values, 'composed-empty');
      expect(ruleStatuses(derived.engine).get('r_record')).toBe('PASS');
      expectOracleMatchesEngine(derived);
    },
  );
});

describe('the emptiness of a nested composed record', () => {
  it('propagates an undetermined descendant instead of calling the outer record present', () => {
    const document = {
      schemaId: 'oracle_nested_composed_empty',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_missing', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_record',
          primitive: 'record',
          fields: [
            {
              fieldId: 'f_subrecord',
              primitive: 'record',
              fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
            },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_note',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_note',
          evaluateOn: 'client',
          expr: 'f_missing',
        },
        {
          ruleId: 'r_record',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.check',
          expr: 'empty(f_record)',
        },
      ],
      messages: { 'm.check': { en: 'Check.' } },
    };
    const derived = engineAndOracle(document, {}, 'nested-composed-empty');
    expect(ruleStatuses(derived.engine).get('r_record')).toBe('UNKNOWN');
    expectOracleMatchesEngine(derived);
  });
});

describe('the arithmetic shapes two clauses define', () => {
  it('matches money and duration zero-divisor refusals', () => {
    // A record-supplied zero reaches the runtime's rounded-division door. The oracle must carry
    // that door's diagnostic, not merely agree that both rules are UNKNOWN.
    const document = {
      schemaId: 'oracle_measured_zero_divisor',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_money', primitive: 'money', control: 'money', currency: 'AUD', scale: 2 },
        { fieldId: 'f_duration', primitive: 'duration', control: 'duration', unit: 'minutes' },
        { fieldId: 'f_factor', primitive: 'decimal', control: 'decimal' },
        {
          fieldId: 'f_money_result',
          primitive: 'money',
          control: 'money',
          currency: 'AUD',
          scale: 2,
        },
        {
          fieldId: 'f_duration_result',
          primitive: 'duration',
          control: 'duration',
          unit: 'minutes',
        },
      ],
      rules: [
        {
          ruleId: 'r_money',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_money_result',
          evaluateOn: 'client',
          expr: 'f_money / f_factor',
        },
        {
          ruleId: 'r_duration',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_duration_result',
          evaluateOn: 'client',
          expr: 'f_duration / f_factor',
        },
      ],
      messages: {},
    };
    const derived = engineAndOracle(
      document,
      {
        f_money: { minor: '1', currency: 'AUD', scale: 2 },
        f_duration: { amount: 1, unit: 'minutes' },
        f_factor: '0',
      },
      'measured-zero-divisor',
    );
    const engine = ruleStatuses(derived.engine);
    expect([engine.get('r_money'), engine.get('r_duration')]).toEqual(['UNKNOWN', 'UNKNOWN']);
    expectOracleMatchesEngine(derived);
  });

  it('matches measured mixed-unit refusals', () => {
    // Overlapping declaration sets make these expressions legal; the values still have to agree.
    // Addition and division therefore reach the runtime's quantity-unit refusal.
    const document = {
      schemaId: 'oracle_mixed_units',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_left', primitive: 'quantity', control: 'quantity', units: ['sqm', 'm'] },
        { fieldId: 'f_right', primitive: 'quantity', control: 'quantity', units: ['sqm', 'm'] },
        { fieldId: 'f_sum', primitive: 'quantity', control: 'quantity', units: ['sqm', 'm'] },
      ],
      rules: [
        {
          ruleId: 'r_sum',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_sum',
          evaluateOn: 'client',
          expr: 'f_left + f_right',
        },
        {
          ruleId: 'r_ratio',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.check',
          expr: 'f_left / f_right == decimal "1"',
        },
      ],
      messages: { 'm.check': { en: 'Check.' } },
    };
    const derived = engineAndOracle(
      document,
      {
        f_left: { value: '6', unit: 'sqm' },
        f_right: { value: '2', unit: 'm' },
      },
      'mixed-units',
    );
    const engine = ruleStatuses(derived.engine);
    expect([engine.get('r_sum'), engine.get('r_ratio')]).toEqual(['UNKNOWN', 'UNKNOWN']);
    expectOracleMatchesEngine(derived);
  });

  it('refuses a negative duration produced by subtraction', () => {
    // MODEL-2.1.24 makes a duration non-negative. The subtraction itself is legal; its negative
    // result is the runtime refusal the independent model must reproduce, not a value to seal.
    const document = {
      schemaId: 'oracle_negative_duration',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_short', primitive: 'duration', control: 'duration', unit: 'minutes' },
        { fieldId: 'f_long', primitive: 'duration', control: 'duration', unit: 'minutes' },
        {
          fieldId: 'f_difference',
          primitive: 'duration',
          control: 'duration',
          unit: 'minutes',
        },
      ],
      rules: [
        {
          ruleId: 'r_difference',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_difference',
          evaluateOn: 'client',
          expr: 'f_short - f_long',
        },
      ],
      messages: {},
    };
    const derived = engineAndOracle(
      document,
      {
        f_short: { amount: 30, unit: 'minutes' },
        f_long: { amount: 60, unit: 'minutes' },
      },
      'negative-duration',
    );
    expect(ruleStatuses(derived.engine).get('r_difference')).toBe('UNKNOWN');
    expectOracleMatchesEngine(derived);
  });

  it('matches duration addition and scaling range refusals', () => {
    // Both operations receive legal safe-integer inputs and produce an amount outside that domain.
    // Their owning runtime operations state different causes, which the report must preserve.
    const document = {
      schemaId: 'oracle_duration_range',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_left', primitive: 'duration', control: 'duration', unit: 'minutes' },
        { fieldId: 'f_right', primitive: 'duration', control: 'duration', unit: 'minutes' },
        { fieldId: 'f_factor', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_sum', primitive: 'duration', control: 'duration', unit: 'minutes' },
        { fieldId: 'f_scaled', primitive: 'duration', control: 'duration', unit: 'minutes' },
      ],
      rules: [
        {
          ruleId: 'r_sum',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_sum',
          evaluateOn: 'client',
          expr: 'f_left + f_right',
        },
        {
          ruleId: 'r_scaled',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_scaled',
          evaluateOn: 'client',
          expr: 'f_left * f_factor',
        },
      ],
      messages: {},
    };
    const derived = engineAndOracle(
      document,
      {
        f_left: { amount: Number.MAX_SAFE_INTEGER, unit: 'minutes' },
        f_right: { amount: 1, unit: 'minutes' },
        f_factor: '2',
      },
      'duration-range',
    );
    const engine = ruleStatuses(derived.engine);
    expect([engine.get('r_sum'), engine.get('r_scaled')]).toEqual(['UNKNOWN', 'UNKNOWN']);
    expectOracleMatchesEngine(derived);
  });

  it('derives an exact quantity result from stored operands wider than 34 digits', () => {
    // EXPR-11.1.2 budgets the exact result, not the stored operands. Equal wide quantities cancel
    // to zero, so refusing either operand before subtraction rejects a result the language carries.
    const wide = `1${'0'.repeat(33)}1`;
    const document = {
      schemaId: 'oracle_wide_quantity',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_left', primitive: 'quantity', control: 'quantity', units: ['sqm'] },
        { fieldId: 'f_right', primitive: 'quantity', control: 'quantity', units: ['sqm'] },
        { fieldId: 'f_difference', primitive: 'quantity', control: 'quantity', units: ['sqm'] },
      ],
      rules: [
        {
          ruleId: 'r_difference',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_difference',
          evaluateOn: 'client',
          expr: 'f_left - f_right',
        },
      ],
      messages: {},
    };
    const derived = engineAndOracle(
      document,
      {
        f_left: { value: wide, unit: 'sqm' },
        f_right: { value: wide, unit: 'sqm' },
      },
      'wide-quantity',
    );
    expect(ruleStatuses(derived.engine).get('r_difference')).toBe('PASS');
    expectOracleMatchesEngine(derived);
  });

  it('derives exact numeric results from stored operands wider than 34 digits', () => {
    // Stored decimals may exceed the result width. Direct cancellation and multiplication by
    // zero produce legal in-budget answers without refusing either operand up front. Numeric sum
    // is a running fold, so its first wide total is refused before the later cancellation.
    const wide = `1${'0'.repeat(33)}1`;
    const document = {
      schemaId: 'oracle_wide_numeric_operands',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_left', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_right', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_factor', primitive: 'decimal', control: 'decimal' },
        {
          fieldId: 'f_numbers',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'decimal' },
          rowKey: { mode: 'assigned' },
        },
      ],
      rules: [
        {
          ruleId: 'r_difference',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.check',
          expr: 'f_left - f_right == decimal "0"',
        },
        {
          ruleId: 'r_product',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.check',
          expr: 'f_left * f_factor == decimal "0"',
        },
        {
          ruleId: 'r_quotient',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.check',
          expr: 'f_left / f_right == decimal "1"',
        },
        {
          ruleId: 'r_sum',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.check',
          expr: 'sum(f_numbers) == decimal "0"',
        },
      ],
      messages: { 'm.check': { en: 'Check.' } },
    };
    const derived = engineAndOracle(
      document,
      {
        f_left: wide,
        f_right: wide,
        f_factor: '0',
        f_numbers: [wide, `-${wide}`],
      },
      'wide-numeric-operands',
    );
    const engine = ruleStatuses(derived.engine);
    expect([
      engine.get('r_difference'),
      engine.get('r_product'),
      engine.get('r_quotient'),
      engine.get('r_sum'),
    ]).toEqual(['PASS', 'PASS', 'PASS', 'UNKNOWN']);
    expectOracleMatchesEngine(derived);
  });

  it('does not round a numeric aggregate before accounting for its carry digits', () => {
    // One hundred ones carry into two additional integer digits. The tiny final operand still
    // participates in the exact result, so a precision sized for one carry digit is insufficient.
    const document = {
      schemaId: 'oracle_numeric_aggregate_carry',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_numbers',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'decimal' },
          rowKey: { mode: 'assigned' },
        },
        { fieldId: 'f_expected', primitive: 'decimal', control: 'decimal' },
      ],
      rules: [
        {
          ruleId: 'r_sum',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.check',
          expr: 'sum(f_numbers) == f_expected',
        },
      ],
      messages: { 'm.check': { en: 'Check.' } },
    };
    const derived = engineAndOracle(
      document,
      {
        f_numbers: [...Array.from({ length: 100 }, () => '1'), `0.${'0'.repeat(299)}1`],
        f_expected: '101',
      },
      'numeric-aggregate-carry',
    );
    expect(ruleStatuses(derived.engine).get('r_sum')).toBe('UNKNOWN');
    expectOracleMatchesEngine(derived);
  });

  it('does not round a quantity sum across a wide exponent gap before checking it', () => {
    // The comprehension's division produces a legal computed quantity with a distant final
    // digit. The exact sum has hundreds of significant digits, so EXPR-11.1.2 refuses it;
    // rounding the addition to a working precision first would incorrectly publish 1.
    const document = {
      schemaId: 'oracle_quantity_exponent_gap',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        {
          fieldId: 'f_quantities',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'quantity', units: ['sqm'], scale: 0 },
          rowKey: { mode: 'assigned' },
        },
        { fieldId: 'f_expected', primitive: 'quantity', control: 'quantity', units: ['sqm'] },
      ],
      rules: [
        {
          ruleId: 'r_sum',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.check',
          expr: `sum(r in f_quantities: if($i == 0, r, r / decimal "1${'0'.repeat(300)}")) == f_expected`,
        },
      ],
      messages: { 'm.check': { en: 'Check.' } },
    };
    const derived = engineAndOracle(
      document,
      {
        f_quantities: [
          { value: '1', unit: 'sqm' },
          { value: '1', unit: 'sqm' },
        ],
        f_expected: { value: '1', unit: 'sqm' },
      },
      'quantity-exponent-gap',
    );
    expect(ruleStatuses(derived.engine).get('r_sum')).toBe('UNKNOWN');
    expectOracleMatchesEngine(derived);
  });

  it('derives money scaling from a stored minor amount wider than 34 digits', () => {
    // Money minor text is an arbitrary-width canonical integer at the wire boundary. Scaling by
    // zero has the exact in-budget result zero, so the operand width cannot itself be a refusal.
    const wide = `1${'0'.repeat(33)}1`;
    const document = {
      schemaId: 'oracle_wide_money',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_amount', primitive: 'money', control: 'money', currency: 'AUD', scale: 2 },
        { fieldId: 'f_factor', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_result', primitive: 'money', control: 'money', currency: 'AUD', scale: 2 },
      ],
      rules: [
        {
          ruleId: 'r_result',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_result',
          evaluateOn: 'client',
          expr: 'f_amount * f_factor',
        },
      ],
      messages: {},
    };
    const derived = engineAndOracle(
      document,
      {
        f_amount: { minor: wide, currency: 'AUD', scale: 2 },
        f_factor: '0',
      },
      'wide-money',
    );
    expect(ruleStatuses(derived.engine).get('r_result')).toBe('PASS');
    expectOracleMatchesEngine(derived);
  });

  it('refuses a money product whose exact intermediate exceeds 34 digits', () => {
    // The engine's money `*` composes exact decimal multiplication with minor-unit rounding;
    // the multiplication's own EXPR-11.1.2 refusal therefore happens before that rounding.
    const document = {
      schemaId: 'oracle_wide_money_product',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_amount', primitive: 'money', control: 'money', currency: 'AUD', scale: 2 },
        { fieldId: 'f_factor', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_result', primitive: 'money', control: 'money', currency: 'AUD', scale: 2 },
      ],
      rules: [
        {
          ruleId: 'r_result',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_result',
          evaluateOn: 'client',
          expr: 'f_amount * f_factor',
        },
      ],
      messages: {},
    };
    const derived = engineAndOracle(
      document,
      {
        f_amount: { minor: '1', currency: 'AUD', scale: 2 },
        f_factor: `1.${'0'.repeat(33)}1`,
      },
      'wide-money-product',
    );
    expect(ruleStatuses(derived.engine).get('r_result')).toBe('UNKNOWN');
    expectOracleMatchesEngine(derived);
  });

  it('refuses a duration product whose exact intermediate exceeds 34 digits', () => {
    // Duration scaling uses the same exact multiplication before whole-unit rounding as money.
    const document = {
      schemaId: 'oracle_wide_duration_product',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_amount', primitive: 'duration', control: 'duration', unit: 'minutes' },
        { fieldId: 'f_factor', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_result', primitive: 'duration', control: 'duration', unit: 'minutes' },
      ],
      rules: [
        {
          ruleId: 'r_result',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_result',
          evaluateOn: 'client',
          expr: 'f_amount * f_factor',
        },
      ],
      messages: {},
    };
    const derived = engineAndOracle(
      document,
      {
        f_amount: { amount: 1, unit: 'minutes' },
        f_factor: `1.${'0'.repeat(33)}1`,
      },
      'wide-duration-product',
    );
    expect(ruleStatuses(derived.engine).get('r_result')).toBe('UNKNOWN');
    expectOracleMatchesEngine(derived);
  });

  it('refuses a measured result beyond the decimal exponent budget', () => {
    // EXPR-11.1.2 admits a leading exponent of 4095 but refuses 4096. Trailing zeroes do not
    // count as significant digits, so a significant-digit check alone cannot catch this result.
    const document = {
      schemaId: 'oracle_quantity_exponent',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_amount', primitive: 'quantity', control: 'quantity', units: ['sqm'] },
        { fieldId: 'f_result', primitive: 'quantity', control: 'quantity', units: ['sqm'] },
      ],
      rules: [
        {
          ruleId: 'r_result',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_result',
          evaluateOn: 'client',
          expr: 'f_amount * 10',
        },
      ],
      messages: {},
    };
    const derived = engineAndOracle(
      document,
      { f_amount: { value: `1${'0'.repeat(4095)}`, unit: 'sqm' } },
      'quantity-exponent',
    );
    expect(ruleStatuses(derived.engine).get('r_result')).toBe('UNKNOWN');
    expectOracleMatchesEngine(derived);
  });

  it('derives a scaled money and a remainder over a computed integer', () => {
    const derived = engineAndOracle(ARITHMETIC_DOCUMENT, { f_count: 7 }, 'arithmetic');
    const engine = ruleStatuses(derived.engine);
    const oracle = ruleStatuses(derived.oracle);
    expect(engine.get('r_control'), 'the oracle harness agrees on the shape both model').toBe(
      'PASS',
    );
    const ruleIds = [
      'r_control',
      'r_money_scaled',
      'r_money_scaled_reverse',
      'r_money_scaled_variadic',
      'r_money_divided',
      'r_computed_remainder',
      'r_computed_floor',
      'r_computed_divisor',
    ] as const;
    const outcomes = (statuses: ReadonlyMap<string, string>): Record<string, string | undefined> =>
      Object.fromEntries(ruleIds.map((ruleId) => [ruleId, statuses.get(ruleId)]));
    expect(outcomes(engine)).toEqual({
      r_control: 'PASS',
      r_money_scaled: 'PASS',
      r_money_scaled_reverse: 'PASS',
      r_money_scaled_variadic: 'PASS',
      r_money_divided: 'PASS',
      r_computed_remainder: 'PASS',
      r_computed_floor: 'PASS',
      r_computed_divisor: 'PASS',
    });
    // One comparison, so a run reports every rule the oracle answers differently rather than
    // only the first.
    expect(outcomes(oracle)).toEqual(outcomes(engine));
    expectOracleMatchesEngine(derived);
  });

  it('derives the measured shapes one clause matrix defines', () => {
    const derived = engineAndOracle(MEASURED_DOCUMENT, MEASURED_INPUT, 'measured');
    const engine = ruleStatuses(derived.engine);
    const ruleIds = [
      'r_quantity_scaled',
      'r_quantity_scaled_reverse',
      'r_quantity_quotient',
      'r_quantity_sum',
      'r_quantity_sum_variadic',
      'r_quantity_difference',
      'r_quantity_ratio',
      'r_duration_total',
      'r_duration_scaled',
      'r_duration_scaled_reverse',
      'r_duration_quotient',
      'r_duration_ratio',
      'r_media_mime',
      'r_media_geo',
    ] as const;
    const outcomes = (statuses: ReadonlyMap<string, string>): Record<string, string | undefined> =>
      Object.fromEntries(ruleIds.map((ruleId) => [ruleId, statuses.get(ruleId)]));
    // The engine admits every shape first, so a difference below reads as the oracle's gap
    // rather than as an expression both implementations refuse.
    expect(outcomes(engine)).toEqual({
      r_quantity_scaled: 'PASS',
      r_quantity_scaled_reverse: 'PASS',
      r_quantity_quotient: 'PASS',
      r_quantity_sum: 'PASS',
      r_quantity_sum_variadic: 'PASS',
      r_quantity_difference: 'PASS',
      r_quantity_ratio: 'PASS',
      r_duration_total: 'PASS',
      r_duration_scaled: 'PASS',
      r_duration_scaled_reverse: 'PASS',
      r_duration_quotient: 'PASS',
      r_duration_ratio: 'PASS',
      r_media_mime: 'PASS',
      r_media_geo: 'PASS',
    });
    // The whole report, so the scaled money and the shifted clock value the rules produced are
    // compared too: a status-only comparison would not see a different amount.
    expectOracleMatchesEngine(derived);
  });
});

describe('payload withholding (paramsWithheld) agreement between runtime and oracle', () => {
  it('withholds session-written write_only parameters identically in both implementations', () => {
    const document = {
      schemaId: 'oracle_params_withheld_write_only',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [{ fieldId: 'f_pin', primitive: 'string', control: 'password' }],
      rules: [
        {
          ruleId: 'r_pin',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_pin',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.pin',
          params: { entered: 'f_pin' },
          expr: 'f_pin == "expected"',
        },
      ],
      messages: { 'm.pin': { en: 'Entered {entered}.' } },
    };
    const derived = engineAndOracle(
      document,
      { f_pin: 'SECRET-PIN-99' },
      'params-withheld-write-only',
      {
        access: [{ fieldId: 'f_pin', access: 'write_only' }],
        sessionWrites: [{ fieldId: 'f_pin' }],
      },
    );
    expect(canonicalizeRestricted(derived.engine)).not.toContain('SECRET-PIN-99');
    expect(canonicalizeRestricted(derived.oracle)).not.toContain('SECRET-PIN-99');
    expect(canonicalizeRestricted(derived.oracle)).toContain('"paramsWithheld":true');
    expectOracleMatchesEngine(derived);
  });

  it('withholds parameters hidden by a visible rule under onHide: exclude and quotes under preserve', () => {
    const document = {
      schemaId: 'oracle_params_withheld_visible_exclude',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_show', primitive: 'boolean', control: 'checkbox' },
        { fieldId: 'f_excluded', primitive: 'string', control: 'text', onHide: 'exclude' },
        { fieldId: 'f_preserved', primitive: 'string', control: 'text', onHide: 'preserve' },
      ],
      rules: [
        // Declare the validate rules BEFORE the visible rules so order-independence is exercised too.
        {
          ruleId: 'r_check_excluded',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.check',
          params: { secret: 'f_excluded' },
          expr: 'false',
        },
        {
          ruleId: 'r_check_preserved',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.check',
          params: { secret: 'f_preserved' },
          expr: 'false',
        },
        {
          ruleId: 'r_vis_excluded',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_excluded',
          evaluateOn: 'client',
          expr: 'f_show',
        },
        {
          ruleId: 'r_vis_preserved',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_preserved',
          evaluateOn: 'client',
          expr: 'f_show',
        },
      ],
      messages: { 'm.check': { en: 'Value {secret}.' } },
    };
    const derived = engineAndOracle(
      document,
      {
        f_show: false,
        f_excluded: 'SECRET-DO-NOT-LEAK',
        f_preserved: 'KEPT-WHEN-HIDDEN',
      },
      'params-withheld-visible-exclude',
    );
    expect(canonicalizeRestricted(derived.engine)).not.toContain('SECRET-DO-NOT-LEAK');
    expect(canonicalizeRestricted(derived.oracle)).not.toContain('SECRET-DO-NOT-LEAK');
    expect(canonicalizeRestricted(derived.oracle)).toContain('"paramsWithheld":true');
    expect(canonicalizeRestricted(derived.oracle)).toContain('KEPT-WHEN-HIDDEN');
    expectOracleMatchesEngine(derived);
  });

  it('withholds descendant parameters when a record container is hidden under onHide: exclude', () => {
    const document = {
      schemaId: 'oracle_params_withheld_container_visible_exclude',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_show', primitive: 'boolean', control: 'checkbox' },
        {
          fieldId: 'f_section',
          primitive: 'record',
          fields: [
            {
              fieldId: 'f_nested',
              primitive: 'record',
              fields: [
                {
                  fieldId: 'f_descendant_secret',
                  primitive: 'string',
                  control: 'text',
                  onHide: 'exclude',
                },
                {
                  fieldId: 'f_descendant_kept',
                  primitive: 'string',
                  control: 'text',
                  onHide: 'preserve',
                },
              ],
            },
          ],
        },
      ],
      rules: [
        // Declare validate rules before the container-targeted visible rule so order-independence
        // and nested descendant indexing (`add_descendants`) are exercised together.
        {
          ruleId: 'r_check_descendant_excluded',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.check',
          params: { secret: 'f_section.f_nested.f_descendant_secret' },
          expr: 'false',
        },
        {
          ruleId: 'r_check_descendant_preserved',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.check',
          params: { secret: 'f_section.f_nested.f_descendant_kept' },
          expr: 'false',
        },
        {
          ruleId: 'r_vis_section',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_section',
          evaluateOn: 'client',
          expr: 'f_show',
        },
      ],
      messages: { 'm.check': { en: 'Value {secret}.' } },
    };
    const derived = engineAndOracle(
      document,
      {
        f_show: false,
        f_section: {
          f_nested: {
            f_descendant_secret: 'NESTED-SECRET-DO-NOT-LEAK',
            f_descendant_kept: 'NESTED-KEPT-WHEN-HIDDEN',
          },
        },
      },
      'params-withheld-container-visible-exclude',
    );
    expect(canonicalizeRestricted(derived.engine)).not.toContain('NESTED-SECRET-DO-NOT-LEAK');
    expect(canonicalizeRestricted(derived.oracle)).not.toContain('NESTED-SECRET-DO-NOT-LEAK');
    expect(canonicalizeRestricted(derived.engine)).toContain('"paramsWithheld":true');
    expect(canonicalizeRestricted(derived.oracle)).toContain('"paramsWithheld":true');
    expect(canonicalizeRestricted(derived.oracle)).toContain('NESTED-KEPT-WHEN-HIDDEN');
    expectOracleMatchesEngine(derived);
  });

  it('omits paramsWithheld for a server-computed parameter identically in runtime and oracle', () => {
    const document = {
      schemaId: 'oracle_params_server_compute_deferred',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_items', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
      ],
      rules: [
        {
          ruleId: 'r_total',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_total',
          evaluateOn: 'server',
          expr: 'f_items * 2',
        },
        {
          ruleId: 'r_check',
          kind: 'validate',
          scope: 'record',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'm.check',
          params: { total: 'f_total' },
          expr: 'false',
        },
      ],
      messages: { 'm.check': { en: 'Total {total}.' } },
    };
    const derived = engineAndOracle(document, { f_items: 3 }, 'params-server-compute-deferred');
    const ruleOf = (report: unknown): Record<string, unknown> | undefined => {
      if (!isRecord(report)) return undefined;
      const rules = report['rules'];
      if (!Array.isArray(rules)) return undefined;
      return rules.find(
        (entry): entry is Record<string, unknown> =>
          isRecord(entry) && entry['ruleId'] === 'r_check',
      );
    };
    const engineRule = ruleOf(derived.engine);
    const oracleRule = ruleOf(derived.oracle);
    expect(engineRule).toBeDefined();
    expect(Object.hasOwn(engineRule ?? {}, 'params')).toBe(false);
    expect(Object.hasOwn(engineRule ?? {}, 'paramsWithheld')).toBe(false);
    expect(oracleRule).toEqual(engineRule);
  });
});
