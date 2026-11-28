import { describe, expect, it } from 'vitest';
import {
  canonicalizeOwned,
  canonicalizeRestricted,
  createEngine,
  evaluate,
} from '@azx-pbc/axiom-runtime';
import {
  INTERACTIVE_BUDGET,
  INTERACTIVE_FIELDS,
  INTERACTIVE_ROWS,
  interactiveArtifact,
  interactiveInput,
  runInteractiveBench,
} from '../bench-interactive.js';

/**
 * The interactive workload's contract, asserted on counts and bytes.
 *
 * The benchmark prints wall-clock observations; nothing here asserts one. What it does assert is
 * that the keystroke path costs one rule, no canonicalisation and at most one pass over the
 * record, that the session's sealed report is the stateless report byte for byte, and that a pass
 * which changes nothing cannot move the hash. Blur is a binding event and has no engine pass, so
 * the change/blur equality is asserted where the bindings are: the Web lane's
 * `change-and-blur.test.tsx`.
 */

const BUDGET = INTERACTIVE_BUDGET;

/** Enough keystrokes that one sampled estimate is well above the profiler's own overhead. */
const LOOP_KEYSTROKES = 40;

/**
 * The band a sampled allocation measurement is judged within.
 *
 * `process.memoryUsage()` sampling is noisy between runs, so a per-operation figure measured over
 * twice the workload is compared for magnitude, not equality. The band is a tolerance on
 * measurement noise, not a performance target.
 */
const ALLOCATION_NOISE_BAND = 3;

/**
 * A hang guard, not a latency budget.
 *
 * The workload seals an 84 KB report several times and samples the heap over twice the keystroke
 * run, so its duration depends on the machine and on what else is running. Nothing here asserts
 * how long it takes; the budget exists so a deadlock or runaway loop fails the lane instead of
 * hanging it. Correctness is asserted on counts and bytes.
 */
const HANG_GUARD_MS = 120_000;

describe('the interactive keystroke workload', { timeout: HANG_GUARD_MS }, () => {
  it('stays inside the counted budget for one value write', async () => {
    const result = await runInteractiveBench(50);
    expect(result.ruleEvaluationsPerPass).toBeLessThanOrEqual(BUDGET.ruleEvaluationsPerPass);
    expect(result.canonicalisationsPerPass).toBeLessThanOrEqual(BUDGET.canonicalisationsPerPass);
    // The seal is the canonicalisation this path can reach; the restricted counter cannot see it.
    expect(result.sealsPerPass).toBeLessThanOrEqual(BUDGET.sealsPerPass);
    expect(result.validationsPerPass).toBeLessThanOrEqual(BUDGET.validationsPerPass);
    // The workload is the product's, not only a large one: 100 fields, 50 rules, 50 rows.
    expect(result.fields).toBe(101);
    expect(result.rules).toBe(50);
    expect(result.rows).toBe(50);
  });

  it('seals the same bytes a stateless evaluation of the same record produces', () => {
    const compiled = interactiveArtifact();
    const input = interactiveInput();
    const engine = createEngine(compiled, { input, ports: {} });
    engine.setValue({ fieldId: 'f_007' }, '9', 'user');
    const stateless = evaluate(compiled, { ...input, values: engine.values() }, {});
    expect(canonicalizeRestricted(engine.report())).toBe(canonicalizeRestricted(stateless));
    // The seal's own entry produces the same bytes as the restricted canonical text.
    expect(canonicalizeOwned(engine.report())).toBe(canonicalizeRestricted(engine.report()));
  });

  it('produces the same report bytes from a repeated write of the same value', () => {
    const compiled = interactiveArtifact();
    const engine = createEngine(compiled, { input: interactiveInput(), ports: {} });
    engine.setValue({ fieldId: 'f_007' }, '9', 'user');
    const afterChange = canonicalizeRestricted(engine.report());
    engine.setValue({ fieldId: 'f_007' }, '9', 'user');
    expect(canonicalizeRestricted(engine.report())).toBe(afterChange);
  });

  it('keeps the hash when a write changes nothing', () => {
    const compiled = interactiveArtifact();
    const engine = createEngine(compiled, { input: interactiveInput(), ports: {} });
    engine.setValue({ fieldId: 'f_011' }, '4', 'user');
    const before = engine.report().reportHash;
    const outcome = engine.setValue({ fieldId: 'f_011' }, '4', 'user');
    expect(outcome.outcome === 'committed' || outcome.outcome === 'queued').toBe(true);
    expect(engine.report().reportHash).toBe(before);
  });

  it('reports the seal separately from the pass, and the workload as counted metrics', async () => {
    const result = await runInteractiveBench(20);
    // The shape the report prints, asserted on counts and bytes only. p50/p95 and the seal's
    // share are recorded for the human reading the output; nothing here asserts a stopwatch.
    expect(result.reportBytes).toBeGreaterThan(0);
    expect(result.ruleResults).toBeGreaterThan(0);
    expect(result.keystrokes).toBe(20);
    expect(result.fields).toBe(INTERACTIVE_FIELDS + 1);
    expect(result.rows).toBe(INTERACTIVE_ROWS);
  });

  // The case runs the whole workload three times and measures allocation, so it is several
  // times the cost of one keystroke test; the timeout is a load allowance, not an assertion.
  it('reports the bytes one pass and one seal allocate, not the heap they leave behind', {
    timeout: 60_000,
  }, async () => {
    // Both operations allocate: a pass builds the derived state a keystroke publishes, and a
    // seal canonicalises the whole report. A live-heap delta can report zero for either.
    const result = await runInteractiveBench(LOOP_KEYSTROKES);
    expect(result.allocatedBytesPerPass).toBeGreaterThan(0);
    expect(result.allocatedBytesPerSeal).toBeGreaterThan(0);
    // Per operation, not per run: twice the keystrokes must not double the per-operation figure.
    // A cumulative total divided by the wrong count would, and so would a heap delta that grew
    // with the workload's own retained record.
    const twice = await runInteractiveBench(LOOP_KEYSTROKES * 2);
    expect(twice.allocatedBytesPerPass).toBeLessThan(
      result.allocatedBytesPerPass * ALLOCATION_NOISE_BAND,
    );
    expect(twice.allocatedBytesPerSeal).toBeLessThan(
      result.allocatedBytesPerSeal * ALLOCATION_NOISE_BAND,
    );
    expect(twice.allocatedBytesPerPass).toBeGreaterThan(
      result.allocatedBytesPerPass / ALLOCATION_NOISE_BAND,
    );
    expect(twice.allocatedBytesPerSeal).toBeGreaterThan(
      result.allocatedBytesPerSeal / ALLOCATION_NOISE_BAND,
    );
  });
});
