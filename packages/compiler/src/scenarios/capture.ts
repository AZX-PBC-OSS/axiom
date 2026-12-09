import {
  andAll,
  assertNever,
  AxiomError,
  canonicalizeRestricted,
  compareCodePoints,
  DEFAULT_EVIDENCE_TIER,
  deriveFormState,
  evaluateForm,
  isRecord,
  isTier,
  isWireValue,
  sameWireValue,
  sealReport,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledRule,
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  FormState,
  Observation,
  ReportFacts,
  RuleResult,
  Tier,
} from '@azx-pbc/axiom-runtime';
import { classifyScenario } from './classifier.js';
import { projectScenarioSubmission, submissionCarriesValue, valueSubjectOf } from './evidence.js';
import type { SubmissionProjection, ValueSubject } from './evidence.js';
import { parseScenarioSuite } from './document.js';
import type { ScenarioAssertion, ScenarioSuiteDocument } from './document.js';
import { validateReferences } from './references.js';
import type { AssertionTarget, CreditRefusal, ScenarioDiagnostic } from './report.js';

/**
 * Capturing a record as a scenario the suite can replay.
 *
 * The report is never accepted from a caller: it is derived from the same `(compiled, input,
 * env)` the captured suite will replay, so evidence minted here belongs to an evaluation that
 * actually happened. The targets are explicit for the same reason — a capture asserts what the
 * caller asked it to assert, never everything the evaluation happened to observe.
 *
 * The record the suite states never carries a value the submission withholds: a masked or
 * redacted member the overlay kept out of the export would otherwise be written into the file a
 * team commits. When the submission changes a value the caller supplied, the capture writes the
 * projected record and re-evaluates it, so the assertions, the hash and the replay describe one
 * answer; a record whose decision reads a withheld value cannot be replayed from its export and
 * is refused rather than recorded as a different decision.
 *
 * A capture is a recording, not a publish claim: a target whose observation holds but earns no
 * coverage credit — a deferred rule, a version-mismatched lookup, an overridden default — is
 * written down with the observation the run produced and reported back as uncredited, so the
 * replay states the same evidence instead of the capture refusing to record what happened. Only
 * an empty target list, a malformed expectation, a target whose value the submission withholds,
 * and a record the suite cannot state are refused, because those state nothing a replay could
 * assert without publishing something the record does not export.
 */

/** One thing to assert about the captured record. */
export type CaptureTarget =
  | {
      readonly kind: 'rule';
      readonly ruleId: string;
      readonly rowKey?: string | number | undefined;
    }
  | { readonly kind: 'gateItem'; readonly ruleId: string; readonly itemId: string }
  | { readonly kind: 'computed'; readonly fieldId: string }
  | { readonly kind: 'hiddenField'; readonly fieldId: string };

/**
 * A captured assertion that holds on replay but proves nothing about a rule's branch.
 *
 * The vocabulary the suite report uses: the target the assertion names and the reason it earns
 * no coverage credit. A consumer that reads the capture as publish evidence must skip these, and
 * one that reads it as a recording keeps them.
 */
export interface CapturedObservation {
  readonly target: AssertionTarget;
  readonly refusal: CreditRefusal;
}

/** What to capture: the scenario's identity and the assertions it must make. */
export interface CaptureOptions {
  readonly scenarioId: string;
  readonly description?: string | undefined;
  readonly targets: readonly CaptureTarget[];
}

/** A captured suite, or why the record could not become one. */
export type CaptureResult =
  | {
      readonly ok: true;
      /** A one-scenario suite that replays to the same decision. */
      readonly suite: ScenarioSuiteDocument;
      /** The suite's canonical text, which is the document a caller writes and reads back. */
      readonly text: string;
      /** The digest of the report this capture derived, from the same evaluation. */
      readonly reportHash: string;
      /**
       * The assertions that hold on replay but earn no coverage credit, each with the reason.
       * Empty when every captured observation is evidence; never a reason to refuse the capture.
       */
      readonly observedOnly: readonly CapturedObservation[];
    }
  | { readonly ok: false; readonly diagnostics: readonly ScenarioDiagnostic[] };

/**
 * Captures one evaluated record as a one-scenario suite.
 *
 * The capture evaluates once, so the assertions, the hashes and the replay all describe one
 * answer. A target that names something the artifact does not declare or that produced no result
 * is refused with its reason, because there is no observation to record. A target that observed
 * a fact earning no coverage credit is recorded and listed in `observedOnly`: the capture is a
 * recording of what happened, and refusing it would hide the stale or deferred evidence a
 * publisher most needs to read.
 */
export function captureScenario(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv,
  options: CaptureOptions,
): CaptureResult {
  // A flattened access projection is a first-class evaluation input, but the suite contract
  // carries access as the overlay the host resolved it from. Capturing this record would write
  // a suite that replays under no access at all, so the evaluations would disagree while the
  // returned hash claimed one of them — refused rather than silently narrowed.
  if (input.access !== undefined) {
    return {
      ok: false,
      diagnostics: [
        {
          code: 'SCENARIOS_INVALID',
          path: '$.scenarios[0].given',
          detail:
            'the record states a resolved access projection, which a scenario suite cannot carry: state the `accessOverlay` the host resolved instead',
        },
      ],
    };
  }
  // Without an overlay there is no suite member that can carry a non-zero standalone access
  // version. Zero is the replay default; anything else would bind the capture to a report the
  // written suite cannot reproduce.
  if (input.overlay === undefined && env.accessVersion !== undefined && env.accessVersion !== 0) {
    return {
      ok: false,
      diagnostics: [
        {
          code: 'SCENARIOS_INVALID',
          path: '$.scenarios[0].given',
          detail:
            'the environment states `accessVersion` without an overlay the suite can carry it in',
        },
      ],
    };
  }
  // A suite runs on the evidence default tier unless it says otherwise, so the capture evaluates the
  // tier its own document states rather than one the replay would infer. A tier outside the pair
  // is refused here for the same reason the runner refuses it: a JavaScript caller bypassed the
  // type, and no evaluation knows that tier.
  const tier = env.tier ?? DEFAULT_EVIDENCE_TIER;
  if (!isTier(tier)) {
    return {
      ok: false,
      diagnostics: [
        {
          code: 'SCENARIOS_INVALID',
          path: '$.scenarios[0].given.tier',
          detail: `\`${String(tier)}\` is not a tier: a run judges at \`server\` or \`client\``,
        },
      ],
    };
  }
  const declared = new Set(compiled.fields.map((field) => field.fieldId));
  const foreign = Object.keys(input.values).find((fieldId) => !declared.has(fieldId));
  if (foreign !== undefined) {
    return {
      ok: false,
      diagnostics: [
        {
          code: 'SCENARIOS_INVALID',
          path: `$.scenarios[0].given.values.${foreign}`,
          detail: `the artifact declares no field \`${foreign}\`, so the suite cannot state it`,
        },
      ],
    };
  }
  const resolved: EvaluationEnv = { ...env, tier };
  // A committed suite must not carry a value the submission withholds: a masked or redacted
  // member the overlay kept out of the export would otherwise be written into the file a team
  // commits. When the projection changes any supplied value, the record the suite states is the
  // record's submission — the values the artifact itself says leave the form — and the capture
  // re-evaluates that record so the assertions, the hash and the replay describe one answer.
  // When it changes nothing supplied, the caller's own record is written unchanged.
  const first = evaluateForm(compiled, input, resolved);
  const firstState = deriveFormState(compiled, first);
  const submission = projectScenarioSubmission({
    compiled,
    input,
    snapshot: first,
    state: firstState,
  });
  if (submission.kind === 'refused') {
    return {
      ok: false,
      diagnostics: [
        {
          code: 'SCENARIOS_INVALID',
          path: '$.scenarios[0].given.values',
          detail: `the record's submission is refused (${submission.code}): a signature would travel without a value it binds, so there is no record the suite could state`,
        },
      ],
    };
  }
  let recorded = input;
  let snapshot = first;
  let state = firstState;
  let projection = submission;
  if (!carriesSuppliedValues(input.values, submission.values)) {
    recorded = { ...input, values: submission.values };
    snapshot = evaluateForm(compiled, recorded, resolved);
    state = deriveFormState(compiled, snapshot);
    const replay = projectScenarioSubmission({ compiled, input: recorded, snapshot, state });
    if (
      replay.kind !== 'values' ||
      canonicalizeRestricted(replay.values) !== canonicalizeRestricted(submission.values)
    ) {
      // The record the suite can state must be a fixed point of the projection: a record whose
      // exported values project to something else is one whose replay would decide a different
      // record, so the capture would hand back a report hash the suite never reaches. That happens
      // when a rule reads a value the submission withholds, which no committed record can carry.
      return {
        ok: false,
        diagnostics: [
          {
            code: 'SCENARIOS_INVALID',
            path: '$.scenarios[0].given.values',
            detail:
              'the submission withholds a value this record decides on: its exported values project to a different record, so no suite could replay the decision a capture would report',
          },
        ],
      };
    }
    projection = replay;
  }
  const evidence = { compiled, input: recorded, snapshot, state };
  const captured = captureAssertions(compiled, snapshot.report, state, options.targets);
  if (captured.diagnostics.length > 0) return { ok: false, diagnostics: captured.diagnostics };
  const withheldTargets = withheldValueTargets(compiled, projection, captured.assertions);
  if (withheldTargets.length > 0) return { ok: false, diagnostics: withheldTargets };
  const classification = classifyScenario(evidence, captured.assertions, projection);
  // A captured assertion that holds on replay but proves nothing is recorded, not refused: the
  // suite states what the run observed, and this list states what that observation is worth. A
  // consumer counting publish credit skips it; a consumer replaying the record keeps it.
  const observedOnly: CapturedObservation[] = classification.assertions.flatMap((assertion) =>
    assertion.passed && !assertion.credit.coverageEligible
      ? [{ target: assertion.target, refusal: assertion.credit.refusal }]
      : [],
  );
  const document = suiteDocument(
    snapshot.report,
    recorded,
    resolved,
    tier,
    options,
    captured.assertions,
  );
  let text: string;
  try {
    text = canonicalizeRestricted(document);
  } catch (cause) {
    if (!(cause instanceof AxiomError)) throw cause;
    return {
      ok: false,
      diagnostics: [{ code: 'SCENARIOS_INVALID', path: cause.path ?? '$', detail: cause.message }],
    };
  }
  const parsed = parseScenarioSuite(text);
  if (!parsed.ok) return parsed;
  // A capture that wrote a suite naming a reference the artifact does not declare would ship
  // evidence nothing can replay, so the capture checks its own output before returning it.
  const invalid = validateReferences(compiled, parsed.suite);
  if (invalid.length > 0) return { ok: false, diagnostics: invalid };
  return {
    ok: true,
    suite: parsed.suite,
    text,
    reportHash: sealReport(snapshot.report).reportHash,
    observedOnly,
  };
}

/** The assertions the observed answer supports for the chosen targets, or why one cannot be. */
function captureAssertions(
  compiled: CompiledSchema,
  report: ReportFacts,
  state: FormState,
  targets: readonly CaptureTarget[],
): {
  readonly assertions: readonly ScenarioAssertion[];
  readonly diagnostics: readonly ScenarioDiagnostic[];
} {
  const assertions: ScenarioAssertion[] = [];
  const diagnostics: ScenarioDiagnostic[] = [];
  for (const [index, target] of targets.entries()) {
    const captured = captureAssertion(compiled, report, state, target);
    if ('detail' in captured) {
      diagnostics.push({
        code: 'SCENARIOS_INVALID',
        path: `$.targets[${String(index)}]`,
        detail: captured.detail,
      });
      continue;
    }
    assertions.push(captured.assertion);
  }
  return { assertions, diagnostics };
}

function captureAssertion(
  compiled: CompiledSchema,
  report: ReportFacts,
  state: FormState,
  target: CaptureTarget,
): { readonly assertion: ScenarioAssertion } | { readonly detail: string } {
  switch (target.kind) {
    case 'rule': {
      const rule = (compiled.rules ?? []).find((entry) => entry.ruleId === target.ruleId);
      if (rule === undefined)
        return { detail: `the artifact declares no rule \`${target.ruleId}\`` };
      const results = report.rules.filter(
        (result) =>
          result.ruleId === target.ruleId &&
          (target.rowKey === undefined || result.rowKey === target.rowKey),
      );
      const observation = captureObservation(report, rule, results);
      if (observation === undefined) {
        return { detail: `\`${target.ruleId}\` produced no result to capture` };
      }
      return {
        assertion: {
          kind: 'rule',
          ruleId: target.ruleId,
          ...(target.rowKey === undefined ? {} : { rowKey: target.rowKey }),
          observation,
        },
      };
    }
    case 'gateItem': {
      const item = state.gates
        .find((gate) => gate.gateId === target.ruleId)
        ?.items.find((entry) => entry.itemId === target.itemId);
      if (item === undefined) {
        return { detail: `gate \`${target.ruleId}\` declares no item \`${target.itemId}\`` };
      }
      return {
        assertion: {
          kind: 'gateItem',
          ruleId: target.ruleId,
          itemId: target.itemId,
          observation: { kind: 'outcome', outcome: item.status },
        },
      };
    }
    case 'computed': {
      const writer = (compiled.rules ?? []).find(
        (rule) =>
          rule.scope !== 'item' &&
          rule.fieldId === target.fieldId &&
          (rule.kind === 'compute' || rule.kind === 'defaultCompute'),
      );
      const result =
        writer === undefined
          ? undefined
          : report.rules.find((entry) => entry.ruleId === writer.ruleId);
      if (writer === undefined || result === undefined || result.status !== 'PASS') {
        return { detail: `\`${target.fieldId}\` holds no decided computed value to capture` };
      }
      return {
        assertion: { kind: 'computed', fieldId: target.fieldId, expected: result.value ?? null },
      };
    }
    case 'hiddenField': {
      const field = state.fields.find((entry) => entry.fieldId === target.fieldId);
      if (field === undefined) {
        return { detail: `the artifact declares no field \`${target.fieldId}\`` };
      }
      if (field.visible) {
        return { detail: `\`${target.fieldId}\` is visible, so it is no evidence of a refusal` };
      }
      return { assertion: { kind: 'fieldHidden', fieldId: target.fieldId } };
    }
    default:
      return { detail: `unhandled capture target ${JSON.stringify(target)}` };
  }
}

/**
 * Whether the submission carries every value the record supplied, unchanged.
 *
 * A projection that adds a member — a computed output the record did not supply — is not a change
 * to the record: the compute rule decides it either way. A supplied value that is withheld,
 * rewritten or dropped is, and then the suite must state the submission instead.
 */
function carriesSuppliedValues(supplied: unknown, projected: unknown): boolean {
  if (Array.isArray(supplied)) {
    if (!Array.isArray(projected) || projected.length !== supplied.length) return false;
    return supplied.every((item, index) => carriesSuppliedValues(item, projected[index]));
  }
  if (isRecord(supplied)) {
    return (
      isRecord(projected) &&
      Object.keys(supplied).every(
        (key) =>
          Object.hasOwn(projected, key) && carriesSuppliedValues(supplied[key], projected[key]),
      )
    );
  }
  return isWireValue(supplied) && isWireValue(projected) && sameWireValue(supplied, projected);
}

/**
 * The targets whose stated value the submission withholds, as the refusals a capture returns.
 *
 * A writer's result is not the record's to export when a policy keeps the field out of the
 * submission, and an assertion that spells it would put the value in the committed suite and in
 * every failure detail. The target is refused rather than redacted because a capture is evidence
 * a replay must reproduce: an assertion whose expected value is not the record's answer proves
 * nothing on replay.
 */
function withheldValueTargets(
  compiled: CompiledSchema,
  projection: SubmissionProjection,
  assertions: readonly ScenarioAssertion[],
): readonly ScenarioDiagnostic[] {
  const diagnostics: ScenarioDiagnostic[] = [];
  for (const [index, assertion] of assertions.entries()) {
    const subject = statedValueSubject(compiled, assertion);
    if (subject === undefined) continue;
    if (submissionCarriesValue(compiled, projection, subject) !== false) continue;
    diagnostics.push({
      code: 'SCENARIOS_INVALID',
      path: `$.targets[${String(index)}]`,
      detail: `the submission withholds \`${describedSubject(subject)}\`, so a capture would publish a value the record does not export; assert an observation the submission carries, or capture a record that exports it`,
    });
  }
  return diagnostics;
}

/** How a refusal names the value one target spells. */
function describedSubject(subject: ValueSubject): string {
  return subject.kind === 'field' ? subject.fieldId : `${subject.arrayFieldId}.${subject.memberId}`;
}

/**
 * The value one assertion spells, when it states one.
 *
 * A `computed` target names its field; a rule observation that states a value names what its
 * writer produces, including the member an item-scoped writer states on each row.
 */
function statedValueSubject(
  compiled: CompiledSchema,
  assertion: ScenarioAssertion,
): ValueSubject | undefined {
  switch (assertion.kind) {
    case 'computed':
      return { kind: 'field', fieldId: assertion.fieldId };
    case 'rule': {
      if (assertion.observation.kind !== 'value') return undefined;
      const rule = (compiled.rules ?? []).find((entry) => entry.ruleId === assertion.ruleId);
      return valueSubjectOf(rule);
    }
    case 'gateItem':
    case 'ready':
    case 'fieldVisible':
    case 'fieldHidden':
    case 'fieldRequired':
    case 'fieldMissingRequired':
    case 'fieldDisabled':
    case 'rowFact':
    case 'gateStatus':
    case 'gateOutcome':
    case 'gateUndeterminedItem':
    case 'screenOutcome':
    case 'screenReason':
    case 'exportIncludes':
    case 'exportExcludes':
    case 'exportValue':
    case 'exportRefused':
      return undefined;
    default:
      return assertNever(assertion);
  }
}

/** The observation one rule's own results state, as the suite can assert it. */
function captureObservation(
  report: ReportFacts,
  rule: CompiledRule,
  results: readonly RuleResult[],
): Observation | undefined {
  if (results.length === 0) return undefined;
  if (rule.kind === 'screen') {
    const outcome = report.screens?.[rule.ruleId]?.outcome;
    return outcome === undefined ? undefined : { kind: 'screen', outcome };
  }
  // A writer states the value it produced when it produced one; an undecided writer states the
  // outcome, which is the claim its assertion can honestly make.
  const only = results.length === 1 ? results[0] : undefined;
  if (
    only !== undefined &&
    only.status === 'PASS' &&
    (rule.kind === 'compute' || rule.kind === 'defaultCompute')
  ) {
    return { kind: 'value', value: only.value ?? null };
  }
  return { kind: 'outcome', outcome: andAll(results.map((result) => result.status)) };
}

/** The wire document a capture writes, in the shape the parser reads back. */
function suiteDocument(
  report: ReportFacts,
  input: EvaluationInput,
  env: EvaluationEnv,
  tier: Tier,
  options: CaptureOptions,
  assertions: readonly ScenarioAssertion[],
): Record<string, unknown> {
  const tables = [...new Set(report.lookups.map((lookup) => lookup.tableId))].sort(
    compareCodePoints,
  );
  return {
    suiteVersion: 1,
    scenarios: [
      {
        scenarioId: options.scenarioId,
        ...(options.description === undefined ? {} : { description: options.description }),
        given: {
          values: input.values,
          ...(input.context === undefined ? {} : { context: input.context }),
          ...(input.overlay === undefined ? {} : { accessOverlay: input.overlay }),
          ...(input.sessionWrites === undefined ? {} : { sessionWrites: input.sessionWrites }),
          ...(input.redacted === undefined ? {} : { redacted: input.redacted }),
          ...(env.recordDate === undefined ? {} : { recordDate: env.recordDate }),
          ...(env.capabilities === undefined ? {} : { capabilities: env.capabilities }),
          tier,
          ...(tables.length === 0 ? {} : { datasets: tables }),
        },
        expect: expectationsOf(assertions),
      },
    ],
  };
}

/** The `expect` block the assertions say, grouped by the wire member each belongs to. */
function expectationsOf(assertions: readonly ScenarioAssertion[]): Record<string, unknown> {
  const rules: Record<string, unknown>[] = [];
  const gateItems: Record<string, unknown>[] = [];
  const hiddenFields: string[] = [];
  const computed: Record<string, unknown> = {};
  for (const assertion of assertions) {
    switch (assertion.kind) {
      case 'rule':
        rules.push({
          ruleId: assertion.ruleId,
          ...(assertion.rowKey === undefined ? {} : { rowKey: assertion.rowKey }),
          ...observationWire(assertion.observation),
        });
        break;
      case 'gateItem':
        gateItems.push({
          ruleId: assertion.ruleId,
          itemId: assertion.itemId,
          ...observationWire(assertion.observation),
        });
        break;
      case 'fieldHidden':
        hiddenFields.push(assertion.fieldId);
        break;
      case 'computed':
        computed[assertion.fieldId] = assertion.expected;
        break;
      default:
        // Capture builds only the four target kinds above. A fifth kind that reached here would
        // be dropped from the document while the capture still reported success, so the gap
        // between `captureAssertions` and this writer is refused rather than written.
        throw new Error(`capture cannot write a ${assertion.kind} expectation`);
    }
  }
  return {
    ...(rules.length === 0 ? {} : { rules }),
    ...(gateItems.length === 0 ? {} : { gateItems }),
    ...(hiddenFields.length === 0 ? {} : { hiddenFields }),
    ...(Object.keys(computed).length === 0 ? {} : { computed }),
  };
}

function observationWire(observation: Observation): Record<string, unknown> {
  switch (observation.kind) {
    case 'outcome':
      return { outcome: observation.outcome };
    case 'screen':
      return { screen: observation.outcome };
    case 'value':
      return { value: observation.value };
    default:
      return assertNever(observation);
  }
}
