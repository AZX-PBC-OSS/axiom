/**
 * The refusal and per-row vocabulary a scenario suite shares.
 *
 * A suite document states row facts, and a refused suite carries diagnostics; both are read by the
 * document reader and by the report it produces. They live apart from the report because the report
 * commits the environment the suite ran under while the environment is declared by the document:
 * keeping the vocabulary a leaf module stops the reader and the report from importing each other.
 */

/**
 * The refusal codes the scenario-suite layer states.
 *
 * `CSV_BOUNDS` is the one a JSON suite cannot produce: a flat matrix that exceeds an input
 * cap. It travels the same diagnostic shape because the CLI prints one line per reason and
 * a caller narrows on the code rather than on the text.
 *
 * A capture states no code of its own: a capture that cannot be written is refused by the
 * same parser and reference checks a hand-written suite passes through, so one document shape
 * has one refusal rather than a second authority in the capture.
 */
export type ScenarioDiagnosticCode = 'SCENARIOS_INVALID' | 'CSV_BOUNDS';

/** One refusal, with the document or artifact location that caused it. */
export interface ScenarioDiagnostic {
  readonly code: ScenarioDiagnosticCode;
  readonly path: string;
  readonly detail: string;
}

/** The per-row facts a scenario may state about one row. */
export type RowFact = 'required' | 'enabled' | 'fillable' | 'missingRequired';
