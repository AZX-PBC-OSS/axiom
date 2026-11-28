import {
  captureScenario,
  parseScenarioCsv,
  parseScenarioSuite,
  runScenarioSuite,
} from '@azx-pbc/axiom-compiler';
import type {
  CaptureOptions,
  CaptureResult,
  ScenarioSuiteDocument,
  ScenarioSuiteOptions,
  ScenarioSuiteParse,
  ScenarioSuiteReport,
} from '@azx-pbc/axiom-compiler';
import type { CompiledSchema, EvaluationEnv, EvaluationInput } from '@azx-pbc/axiom-runtime';

/**
 * The studio's scenario surface: capture a record that was actually evaluated, import a suite an
 * author wrote as JSON or as a spreadsheet matrix, and replay both through the compiler's one
 * runner.
 *
 * A capture evaluates the record it writes down, so the evidence it produces belongs to a real
 * decision; a CSV matrix is read into the very same closed suite document, so a spreadsheet and a
 * JSON suite execute one way. The studio adds no runner of its own — a suite that passes here is
 * a suite the CLI and the publish gate execute.
 */

/** One captured record as a one-scenario suite, with the report hash it was derived from. */
export function capture(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv,
  options: CaptureOptions,
): CaptureResult {
  return captureScenario(compiled, input, env, options);
}

/** A suite written as JSON, read through the closed scenario contract. */
export function importJsonSuite(source: string): ScenarioSuiteParse {
  return parseScenarioSuite(source);
}

/**
 * A suite written as a flat matrix, read into the same closed document a JSON suite is.
 *
 * The artifact is stated because a cell's primitive is the field's declaration: an integer cell
 * and a text cell share no spelling rule, so the matrix cannot be read without the declarations
 * it names.
 */
export function importCsvSuite(source: string, compiled: CompiledSchema): ScenarioSuiteParse {
  return parseScenarioCsv(source, compiled);
}

/** Replays one suite against the artifact and answers the run's report. */
export function replay(
  compiled: CompiledSchema,
  suite: ScenarioSuiteDocument,
  options: ScenarioSuiteOptions = {},
): ScenarioSuiteReport {
  return runScenarioSuite(compiled, suite, options);
}
