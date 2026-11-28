/** `axiom-cli test`: execute a schema's evidence and enforce publish readiness. */
import { parseArgs } from 'node:util';
import { assertNever, DEFAULT_EVIDENCE_TIER } from '@azx-pbc/axiom-runtime';
import type { EmbeddedVector, VectorVerdict } from '../publish/vectors.js';
import { publishReport, verifyPublishReadiness } from '../publish/verify.js';
import type { PublishGap } from '../publish/readiness.js';
import { describeTarget } from '../scenarios/report.js';
import {
  COMMAND_PARSE,
  DATASET_OPTIONS,
  HELP_OPTION,
  MAX_DIAGNOSTICS_OPTION,
  handleUniversalOptions,
  parsedOrUsage,
  readCoverage,
  readDiagnosticCap,
  singlePositional,
} from './args.js';
import type { DiagnosticCap } from './args.js';
import { agrees, counted, noun } from './count.js';
import { displayPath, STDIO_PATH } from './read.js';
import { emitCanonicalJson } from './render.js';
import { loadSchema } from './schema.js';
import { suiteReport } from './suite-report.js';
import { readSuites } from './suites.js';
import { printErrorLine, printLine } from './terminal.js';
import { USAGE, EXIT_FAILED, EXIT_OK, EXIT_USAGE } from './usage.js';

const TEST_OPTIONS = {
  ...DATASET_OPTIONS,
  ...MAX_DIAGNOSTICS_OPTION,
  ...HELP_OPTION,
  suite: { type: 'string', multiple: true },
  coverage: { type: 'string' },
  out: { type: 'string' },
} as const;

/**
 * Prints the failed vectors within the diagnostic budget the operator named.
 *
 * A case is one line plus the explanation lines that name its repair, so the budget is spent in
 * that order: the first cases are explained whole and a matrix larger than the cap ends by
 * counting what it withheld, exactly like a suite's failure lines. A vector matrix is authored
 * evidence like a suite, and neither may outgrow the interface that reports it.
 */
function reportVectorFailures(
  label: string,
  vectors: readonly EmbeddedVector[],
  cap: DiagnosticCap,
): void {
  const failed = vectors.filter(isFailedVector);
  let remaining = cap === 'all' ? Number.POSITIVE_INFINITY : cap;
  let shown = 0;
  let withheldLines = 0;
  for (const vector of failed) {
    if (remaining === 0) break;
    const verdict = vector.verdict;
    // A vector that could not be read at all states that in its detail; every other failure names
    // the case the author wrote.
    const subject =
      vector.caseId === undefined
        ? `rule ${vector.ruleId}`
        : `rule ${vector.ruleId} case ${vector.caseId}`;
    printErrorLine(`${label}: ${subject}: ${verdict.detail}`);
    remaining -= 1;
    shown += 1;
    for (const line of verdict.explanation) {
      if (remaining === 0) {
        withheldLines += 1;
        continue;
      }
      printErrorLine(`${label}: ${subject}:${line}`);
      remaining -= 1;
    }
  }
  const withheldCases = failed.length - shown;
  if (withheldCases > 0) {
    printErrorLine(
      `${label}: … and ${String(withheldCases)} more ${noun(withheldCases, 'failing case')} withheld; run again with --max-diagnostics=all to see them`,
    );
  }
  if (withheldLines > 0) {
    printErrorLine(
      `${label}: … and ${String(withheldLines)} more ${noun(withheldLines, 'explanation line')} withheld; run again with --max-diagnostics=all to see them`,
    );
  }
}

/** Whether a vector's verdict is a claim the run executed and that did not hold. */
function isFailedVector(
  vector: EmbeddedVector,
): vector is EmbeddedVector & { readonly verdict: Extract<VectorVerdict, { ok: false }> } {
  return !vector.verdict.ok;
}

/** Prints a report line list, bounded by the cap, with one line counting what was withheld. */
function printBounded(
  label: string,
  lines: readonly string[],
  cap: DiagnosticCap,
  singular: string,
): void {
  const shown = cap === 'all' ? lines : lines.slice(0, cap);
  for (const line of shown) printErrorLine(line);
  const withheld = lines.length - shown.length;
  if (withheld > 0) {
    printErrorLine(
      `${label}: … and ${String(withheld)} more ${noun(withheld, singular)} withheld; run again with --max-diagnostics=all to see them`,
    );
  }
}

/**
 * Whether a gap is a claim the run executed and that did not hold.
 *
 * `--coverage=report` reports missing coverage but refuses a run whose evidence failed: reading a
 * gap about a branch nobody asserted is a coverage decision, while a failed assertion, an
 * unreadable embedded expectation, a refused suite, an unbound table or a device artifact the run
 * cannot execute is a run that could not do what it was asked.
 */
export function isFailedClaim(gap: PublishGap): boolean {
  switch (gap.kind) {
    case 'failed_vector':
    case 'failed_scenario':
    case 'unreadable_expectation':
    case 'invalid_suite':
    case 'stale_behavior':
    case 'stale_dataset':
    case 'client_artifact':
    case 'conflicting_environment':
      return true;
    case 'no_evidence':
    case 'no_firing':
    case 'no_non_firing':
      return false;
    default:
      return assertNever(gap.kind);
  }
}

export async function runTest(args: readonly string[]): Promise<number> {
  const parsed = parsedOrUsage(
    () => parseArgs({ args, options: TEST_OPTIONS, ...COMMAND_PARSE }),
    USAGE.test,
    TEST_OPTIONS,
  );
  if (parsed === undefined) return EXIT_USAGE;
  const handled = handleUniversalOptions(parsed, TEST_OPTIONS, USAGE.test);
  if (handled !== undefined) return handled;
  const target = singlePositional(parsed.positionals, USAGE.test);
  if (target === undefined) return EXIT_USAGE;
  const cap = readDiagnosticCap(parsed.values['max-diagnostics'], USAGE.test);
  if (cap === undefined) return EXIT_USAGE;
  const mode = readCoverage(parsed.values.coverage, USAGE.test);
  if (mode === undefined) return EXIT_USAGE;
  // A vector states what the artifact does, so it runs on the evidence default tier: a client
  // artifact replaces server rules with stubs, and their vectors would report the stub's verdict.
  // A case may name its own tier, capabilities and record date.
  const loaded = await loadSchema(
    target,
    parsed.values.dataset ?? [],
    parsed.values.declaration ?? [],
    USAGE.test,
    cap,
    DEFAULT_EVIDENCE_TIER,
  );
  if (!loaded.ok) return loaded.exitCode;
  const suites = await readSuites(parsed.values.suite ?? [], cap, loaded.compiled.schema);
  if (!suites.ok) return suites.exitCode;

  const label = displayPath(target);
  const verification = verifyPublishReadiness(loaded.compiled.schema, {
    ...(loaded.datasets.length === 0
      ? {}
      : { datasets: loaded.datasets.map((dataset) => dataset.document) }),
    ...(suites.suites.length === 0 ? {} : { suites: suites.suites.map((suite) => suite.suite) }),
    // A rule a declaration compiled to is part of the gate, but its id is not the author's
    // spelling; the compile reports where each one came from so the gap names the member.
    ...(loaded.compiled.declarationOrigins.length === 0
      ? {}
      : { declarations: loaded.compiled.declarationOrigins }),
  });
  // `--out -` makes stdout the report, so every human line moves to the diagnostics stream and a
  // caller piping the report reads only the report.
  const written = parsed.values.out;
  const summary = written === STDIO_PATH ? printErrorLine : printLine;

  reportVectorFailures(label, verification.vectors, cap);
  // A suite the run could not execute (its data identity could not be stated) is named with the
  // reason rather than dropped: silence would read as "nothing ran", which is a different fact.
  const refusal = verification.ready ? undefined : verification.gaps[0]?.detail;
  const notRun = suites.suites.length > verification.suites.length ? refusal : undefined;
  const suiteLines = suiteReport(suites.suites, verification.suites, notRun);
  for (const line of suiteLines.summaries) summary(line);
  printBounded(label, suiteLines.failures, cap, 'assertion failure');
  // A hint names a target, and a row-scoped target is one per row of the record the suite carried,
  // so this channel grows with the run's data rather than with the artifact: it is bounded by the
  // same cap, and the whole list stays in the `--out` report's `observedOnly`.
  // A hint says "this observation proves nothing, assert one that does". A ready run has no gap
  // left to act on, so the terminal stays quiet about hints it cannot fix; the `--out` report
  // still carries every one of them for a later reader.
  if (!verification.ready) {
    printBounded(
      label,
      verification.observedOnly.map(
        (hint) =>
          `${label}: not credited: ${describeTarget(hint.target)}: observed, but proves nothing (${hint.refusal})`,
      ),
      cap,
      'uncredited observation',
    );
  }

  const total = verification.vectors.length;
  const failed = verification.vectors.filter((vector) => !vector.verdict.ok).length;
  summary(
    `${label}: ${counted(total, 'case')}, ${String(total - failed)} passed, ${String(failed)} failed`,
  );

  const gaps = verification.ready ? [] : verification.gaps;
  if (mode === 'report') {
    // A gap names a rule whose evidence is still owed or did not hold, so the rules without one
    // are the rules the run covered. Counting that way keeps the summary tied to the same gaps
    // the line below prints, and a constant rule's one reachable branch is the requirement it is
    // measured against.
    const unproven = new Set(gaps.flatMap((gap) => (gap.ruleId === undefined ? [] : [gap.ruleId])));
    const satisfied = verification.coverage.filter(
      (entry) => entry.attempts > 0 && !unproven.has(entry.ruleId),
    ).length;
    summary(
      `${label}: coverage: ${String(satisfied)} of ${counted(verification.coverage.length, 'rule')} ${agrees(satisfied, 'has', 'have')} the evidence publishing requires`,
    );
  }
  // The gaps are a diagnostics channel like the vector and suite failures, and a run over a
  // large artifact earns one per rule. The cap bounds the terminal, never the verdict: the
  // `--out` report keeps every gap, which is the count a later reader acts on.
  printBounded(
    label,
    gaps.map((gap) =>
      mode === 'require'
        ? `${label}: ${gap.path}: not ready to publish: ${gap.detail}`
        : `${label}: ${gap.path}: publish gap (${gap.kind}): ${gap.detail}`,
    ),
    cap,
    'publish gap',
  );

  const refused = mode === 'require' ? gaps.length > 0 : gaps.some(isFailedClaim);
  if (written !== undefined) {
    // Every document this run read is an input, so `--out` cannot replace the schema, a suite or
    // the table a run judged its evidence against.
    const emitted = await emitCanonicalJson(written, publishReport(verification), [
      target,
      ...(parsed.values.suite ?? []),
      ...(parsed.values.dataset ?? []),
      ...(parsed.values.declaration ?? []),
    ]);
    if (emitted !== EXIT_OK) return emitted;
  }
  return refused ? EXIT_FAILED : EXIT_OK;
}
