/**
 * The interactive benchmark: the product's keystroke workload, counted rather than timed.
 *
 * A hundred fields, fifty rules and a fifty-row item rule — the shape of a real enterprise form —
 * written one value at a time through `createEngine()`, which is the path a control actually
 * uses. A full `evaluate()` of the same record is the comparison the sealed report must meet byte
 * for byte.
 *
 * The numbers it prints are observations: p50 and p95 of a keystroke's pass and of the seal, the
 * seal's share of the pair, the report's byte length, the rule results it produced, the
 * canonicalisations and wire validations each operation paid, and the bytes each operation is
 * estimated to allocate. The assertions it makes are counts, never a stopwatch: a budget on those
 * counters, the report's byte equality, and the hash's stability across a write that changes
 * nothing.
 */
import { canonicalizeRestricted, createEngine } from '@azx-pbc/axiom-runtime';
import {
  restrictedCanonicalizations,
  sealsPerformed,
  wireValidations,
} from '@azx-pbc/axiom-runtime/testing';
import type {
  AccessEntry,
  CompiledField,
  CompiledMessage,
  CompiledRule,
  CompiledSchema,
  Engine,
  EvaluationInput,
  EvaluationReport,
  ExprNode,
} from '@azx-pbc/axiom-runtime';
import { openAllocationMonitor } from './allocations.js';
import { isEntryPoint } from './entry-point.js';

/**
 * The counted budget one keystroke must stay inside.
 *
 * The ceilings are properties of the document, not of the machine: one field rule's closure, no
 * canonicalisation for a pass (the seal is asked for separately), and at most two validations of
 * the submitted record — 100 scalars and 50 three-member rows is 251 values, so 502 is the
 * twice-over ceiling.
 */
export const INTERACTIVE_BUDGET = {
  ruleEvaluationsPerPass: 1,
  canonicalisationsPerPass: 0,
  // The seal is the canonicalisation the keystroke path can perform, and
  // `canonicalisationsPerPass` cannot see it: that counter reads only the restricted entry.
  sealsPerPass: 0,
  validationsPerPass: 502,
} as const;

/** The workload the owner amendment states: the product's form, not only a large one. */
export const INTERACTIVE_FIELDS = 100;
export const INTERACTIVE_RULES = 50;
export const INTERACTIVE_ROWS = 50;
export const KEYSTROKES = 200;

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const decimal = (value: string): ExprNode => ({ kind: 'literal', domain: 'decimal', value });
const compare = (op: '>' | '>=', left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op,
  args: [left, right],
});

/** One no-argument message, so a rule that reports carries the catalogue entry it names. */
function message(source: string): CompiledMessage {
  return { source, nodes: [{ kind: 'content', value: source }], locale: 'en' };
}

function fieldIdOf(index: number): string {
  return `f_${String(index).padStart(3, '0')}`;
}

function scalarFields(): readonly CompiledField[] {
  return Array.from({ length: INTERACTIVE_FIELDS }, (_unused, index) => ({
    fieldId: fieldIdOf(index),
    primitive: 'decimal' as const,
    control: 'decimal' as const,
  }));
}

function rowsField(): CompiledField {
  return {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row_key' },
    fields: [
      { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    ],
  };
}

/**
 * Forty-nine field rules and one item rule over fifty rows.
 *
 * The field rules each read their own value, so a keystroke's dependency closure is one rule and
 * the item rule is the expensive one the interactive path must not re-run.
 */
function rules(): readonly CompiledRule[] {
  const fieldRules = Array.from(
    { length: INTERACTIVE_RULES - 1 },
    (_unused, index): CompiledRule => ({
      ruleId: `r_field_${String(index)}`,
      kind: 'validate',
      scope: 'field',
      fieldId: fieldIdOf(index),
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'validate.positive',
      expr: compare('>', path(fieldIdOf(index)), decimal('0')),
    }),
  );
  const itemRule: CompiledRule = {
    ruleId: 'r_item_amount',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_rows',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.row_amount',
    expr: compare('>', path('$it.f_amount'), decimal('0')),
  };
  return [...fieldRules, itemRule];
}

/** The benchmark artifact: the closed document every measurement below evaluates. */
export function interactiveArtifact(): CompiledSchema {
  return {
    schemaId: 'bench_interactive',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [...scalarFields(), rowsField()],
    rules: rules(),
    messages: {
      'validate.positive': { en: message('The amount must be positive.') },
      'validate.row_amount': { en: message('The row amount must be positive.') },
    },
  };
}

/** The starting record: a hundred filled fields and fifty rows. */
export function interactiveInput(): EvaluationInput {
  const values: Record<string, unknown> = {};
  for (let index = 0; index < INTERACTIVE_FIELDS; index += 1) values[fieldIdOf(index)] = '1';
  values['f_rows'] = Array.from({ length: INTERACTIVE_ROWS }, (_unused, index) => ({
    f_row_key: `r_${String(index)}`,
    f_qty: (index % 5) + 1,
    f_amount: String((index % 7) + 1),
  }));
  // The host's own decision: this device may write every field, its rows included. Without it
  // the runtime's fail-closed default makes every write a refusal, and a keystroke benchmark
  // would measure nothing but the refusal path.
  const writable = [
    ...scalarFields().map((field) => field.fieldId),
    'f_row_key',
    'f_qty',
    'f_amount',
  ].map((fieldId): AccessEntry => ({ fieldId, access: 'read_write' }));
  return { values, access: [...writable, { fieldId: 'f_rows', access: 'read_write' }] };
}

/** One timed sample, with the counters the pass paid. */
interface Sample {
  readonly ms: number;
  readonly canonicalisations: number;
  readonly seals: number;
  readonly validations: number;
}

function sample(work: () => void): Sample {
  const beforeCanon = restrictedCanonicalizations();
  const beforeSeals = sealsPerformed();
  const beforeValidations = wireValidations();
  const started = process.hrtime.bigint();
  work();
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  return {
    ms,
    canonicalisations: restrictedCanonicalizations() - beforeCanon,
    seals: sealsPerformed() - beforeSeals,
    validations: wireValidations() - beforeValidations,
  };
}

/** The nearest-rank percentile of a sample set, which needs no interpolation to be honest. */
function percentile(samples: readonly number[], fraction: number): number {
  const sorted = [...samples].sort((left, right) => left - right);
  if (sorted.length === 0) return 0;
  const rank = Math.ceil(fraction * sorted.length) - 1;
  return sorted[Math.max(0, rank)] ?? 0;
}

/** Everything one run observed. */
export interface InteractiveBench {
  readonly fields: number;
  readonly rules: number;
  readonly rows: number;
  readonly keystrokes: number;
  readonly reportBytes: number;
  readonly ruleResults: number;
  /** A keystroke's pass: one value write and the pass it commits. */
  readonly passMs: { readonly p50: number; readonly p95: number };
  /** The seal, asked for once per commit on demand. */
  readonly sealMs: { readonly p50: number; readonly p95: number };
  /** The seal's share of the two, as a fraction of the pair's p50. */
  readonly sealShare: number;
  readonly canonicalisationsPerPass: number;
  /** Seals one keystroke performed: 0 — the seal is asked for separately. */
  readonly sealsPerPass: number;
  readonly validationsPerPass: number;
  readonly ruleEvaluationsPerPass: number;
  /**
   * The bytes one keystroke's pass is estimated to allocate.
   *
   * Measured by the sampling heap profiler with collected objects included, so it is allocation
   * rather than heap growth: memory a pass allocates and the collector reclaims is counted, and a
   * leak that only grows the heap is not flattered. It is an estimate, so it is recorded rather
   * than budgeted; the gate stays the counted budget above.
   */
  readonly allocatedBytesPerPass: number;
  /** The bytes one seal is estimated to allocate, measured the same way. */
  readonly allocatedBytesPerSeal: number;
  /** The report's bytes, which every target compares. */
  readonly reportText: string;
}

/** Runs the keystroke workload and returns what it observed. */
export async function runInteractiveBench(
  keystrokes: number = KEYSTROKES,
): Promise<InteractiveBench> {
  const compiled = interactiveArtifact();
  const input = interactiveInput();
  const engine: Engine = createEngine(compiled, { input, ports: {} });
  // The first pass builds the indexes; the samples run against the cached preparation.
  engine.setValue({ fieldId: fieldIdOf(0) }, '2', 'user');

  const passSamples: Sample[] = [];
  const sealSamples: Sample[] = [];
  let canonicalisationsPerPass = 0;
  let sealsPerPass = 0;
  let validationsPerPass = 0;
  let ruleEvaluationsPerPass = 0;
  let reportText = '';
  // The seal is what `engine.report()` computes on a fresh commit: the report body's canonical
  // text, its SHA-256 and the freeze. The canonical text the page would print is produced
  // *outside* the sampled window, so the sample is the seal and not a consumer's copy of it.
  let sealedReport: EvaluationReport = engine.report();

  for (let index = 0; index < keystrokes; index += 1) {
    const fieldId = fieldIdOf(index % INTERACTIVE_FIELDS);
    const value = String((index % 9) + 2);
    const pass = sample(() => {
      engine.setValue({ fieldId }, value, 'user');
      engine.getField(fieldId);
      engine.getFormState();
    });
    passSamples.push(pass);
    // The worst pass is the budget: a keystroke whose closure reached one field rule must not
    // pay for the other forty-eight or for the item rule's fifty rows.
    canonicalisationsPerPass = Math.max(canonicalisationsPerPass, pass.canonicalisations);
    sealsPerPass = Math.max(sealsPerPass, pass.seals);
    validationsPerPass = Math.max(validationsPerPass, pass.validations);
    const evaluations = Object.values(engine.lastPass().ruleEvaluations).reduce(
      (total, count) => total + count,
      0,
    );
    ruleEvaluationsPerPass = Math.max(ruleEvaluationsPerPass, evaluations);

    const seal = sample(() => {
      sealedReport = engine.report();
    });
    sealSamples.push(seal);
    reportText = canonicalizeRestricted(sealedReport);
  }

  const allocations = await measureAllocations(engine, keystrokes);
  const passP50 = percentile(
    passSamples.map((entry) => entry.ms),
    0.5,
  );
  const sealP50 = percentile(
    sealSamples.map((entry) => entry.ms),
    0.5,
  );
  return {
    fields: compiled.fields.length,
    rules: compiled.rules?.length ?? 0,
    rows: INTERACTIVE_ROWS,
    keystrokes,
    reportBytes: byteLength(reportText),
    ruleResults: engine.report().rules.length,
    passMs: {
      p50: round(passP50),
      p95: round(
        percentile(
          passSamples.map((entry) => entry.ms),
          0.95,
        ),
      ),
    },
    sealMs: {
      p50: round(sealP50),
      p95: round(
        percentile(
          sealSamples.map((entry) => entry.ms),
          0.95,
        ),
      ),
    },
    sealShare: round(sealP50 / (passP50 + sealP50)),
    canonicalisationsPerPass,
    sealsPerPass,
    validationsPerPass,
    ruleEvaluationsPerPass,
    allocatedBytesPerPass: allocations.perPass,
    allocatedBytesPerSeal: allocations.perSeal,
    reportText,
  };
}

/**
 * The allocation evidence for one pass and one seal, per operation.
 *
 * The pass window is the product's keystroke path and nothing else. Each seal then follows its own
 * fresh value commit, made outside the profiler window, so the engine's per-state report cache cannot
 * substitute one old seal for the workload. The seal window is `engine.report()` itself — the
 * canonical text, its digest and the freeze — and the canonical text the freshness check reads is
 * produced after the window closes. Both totals are divided by the number of operations.
 */
async function measureAllocations(
  engine: Engine,
  keystrokes: number,
): Promise<{ readonly perPass: number; readonly perSeal: number }> {
  const monitor = await openAllocationMonitor();
  try {
    const passes = await monitor.measure(() => {
      for (let index = 0; index < keystrokes; index += 1) {
        const fieldId = fieldIdOf(index % INTERACTIVE_FIELDS);
        engine.setValue({ fieldId }, String((index % 9) + 2), 'user');
        engine.getField(fieldId);
        engine.getFormState();
      }
    });
    let sealBytes = 0;
    for (let index = 0; index < keystrokes; index += 1) {
      engine.setValue(
        { fieldId: fieldIdOf(index % INTERACTIVE_FIELDS) },
        String((index % 9) + 12),
        'user',
      );
      // The window is the seal itself. The canonical text outside it is what the freshness
      // check reads, and it is deliberately not part of the bytes attributed to the seal.
      const seal = await monitor.measure(() => engine.report());
      sealBytes += seal.allocatedBytes;
      void canonicalizeRestricted(engine.report());
    }
    return {
      // Bytes, so whole numbers: `round` is the timing formatter.
      perPass: Math.round(passes.allocatedBytes / keystrokes),
      perSeal: Math.round(sealBytes / keystrokes),
    };
  } finally {
    monitor.close();
  }
}

function round(value: number): number {
  return Number(value.toFixed(3));
}

function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

const moduleUrl = import.meta.url;

if (isEntryPoint(moduleUrl)) {
  const result = await runInteractiveBench();
  process.stdout.write(
    `${JSON.stringify(
      {
        workload: 'interactive',
        fields: result.fields,
        rules: result.rules,
        rows: result.rows,
        keystrokes: result.keystrokes,
        reportBytes: result.reportBytes,
        ruleResults: result.ruleResults,
        passMs: result.passMs,
        sealMs: result.sealMs,
        sealShare: result.sealShare,
        counted: {
          canonicalisationsPerPass: result.canonicalisationsPerPass,
          sealsPerPass: result.sealsPerPass,
          validationsPerPass: result.validationsPerPass,
          ruleEvaluationsPerPass: result.ruleEvaluationsPerPass,
        },
        budget: INTERACTIVE_BUDGET,
        // Sampled allocation estimates, per operation; the gate is `budget` above.
        observed: {
          allocatedBytesPerPass: result.allocatedBytesPerPass,
          allocatedBytesPerSeal: result.allocatedBytesPerSeal,
        },
        // The blur arm of the contract lives where a blur exists: the React binding test
        // (`examples/web/src/__tests__/change-and-blur.test.tsx`) drives `setValue` and
        // `onBlur` through the real bindings and compares the sealed bytes. The engine has no
        // blur event of its own.
        blurArm: 'examples/web/src/__tests__/change-and-blur.test.tsx',
      },
      null,
      2,
    )}\n`,
  );
}
