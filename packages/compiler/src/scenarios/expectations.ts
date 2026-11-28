import { andAll, assertNever, canonicalizeRestricted, isRecord } from '@azx-pbc/axiom-runtime';
import type {
  GateItemResult,
  Observation,
  RuleKind,
  RuleResult,
  ScreenOutcome,
} from '@azx-pbc/axiom-runtime';
import type { ScenarioAssertion } from './document.js';
import {
  atRow,
  itemOf,
  projectionPathOf,
  resultsOf,
  ruleOf,
  submissionCarries,
  submissionCarriesValue,
  valueSubjectOf,
  writerOf,
  writersOf,
} from './evidence.js';
import type { ScenarioFacts } from './evidence.js';
import type { AssertionTarget } from './report.js';

/**
 * Whether one assertion holds, and what the run stated instead when it did not.
 *
 * Judgement is one walk over the facts, one variant per assertion kind, so a failure names the
 * fact that did not hold rather than a generic mismatch. Credit is a separate question —
 * `credit.ts` — because a passing assertion can be true without proving anything about a rule.
 */

/** Whether one assertion held. A failed one states what was observed instead. */
type Verdict = { readonly passed: true } | { readonly passed: false; readonly detail: string };

/** What one assertion names and whether it held. */
export interface Judgement {
  readonly target: AssertionTarget;
  readonly verdict: Verdict;
}

/** Judges one assertion against one evaluation's facts. */
export function judgeAssertion(facts: ScenarioFacts, assertion: ScenarioAssertion): Judgement {
  switch (assertion.kind) {
    case 'rule':
      return judgeRule(facts, assertion);
    case 'gateItem':
      return judgeGateItem(facts, assertion);
    case 'ready':
      return judgeReady(facts, assertion);
    case 'computed':
      return judgeComputed(facts, assertion);
    case 'rowFact':
      return judgeRow(facts, assertion);
    case 'gateStatus':
      return judgeGateStatus(facts, assertion);
    case 'gateOutcome':
      return judgeGateOutcome(facts, assertion);
    case 'gateUndeterminedItem':
      return judgeGateUndeterminedItem(facts, assertion);
    case 'screenOutcome':
      return judgeScreenOutcome(facts, assertion);
    case 'screenReason':
      return judgeScreenReason(facts, assertion);
    case 'exportIncludes':
    case 'exportExcludes':
    case 'exportValue':
      return judgeExport(facts, assertion);
    case 'exportRefused':
      return judgeExportRefused(facts, assertion);
    case 'fieldVisible':
    case 'fieldHidden':
    case 'fieldRequired':
    case 'fieldMissingRequired':
    case 'fieldDisabled':
      return judgeField(facts, assertion);
    default:
      return assertNever(assertion);
  }
}

function judgeRule(
  facts: ScenarioFacts,
  assertion: Extract<ScenarioAssertion, { kind: 'rule' }>,
): Judgement {
  const { ruleId, rowKey, observation } = assertion;
  const target: AssertionTarget = {
    kind: 'rule',
    ruleId,
    ...(rowKey === undefined ? {} : { rowKey }),
  };
  const rule = ruleOf(facts, ruleId);
  const results = resultsOf(facts, ruleId).filter(
    (result) => rowKey === undefined || result.rowKey === rowKey,
  );
  // A row the assertion names must have produced a result; a rule with no results at all is the
  // zero-row case, which folds vacuously and earns no credit rather than failing.
  if (results.length === 0 && rowKey !== undefined) {
    return {
      target,
      verdict: {
        passed: false,
        detail: `\`${ruleId}\` produced no result at row ${String(rowKey)}`,
      },
    };
  }
  const valueSubject = observation.kind === 'value' ? valueSubjectOf(rule) : undefined;
  const carried =
    valueSubject === undefined
      ? undefined
      : submissionCarriesValue(facts.compiled, facts.projection, valueSubject);
  const compared = compareObservation(
    ruleId,
    {
      kind: rule?.kind,
      results,
      screen: facts.screens.get(ruleId)?.outcome,
      ...(carried === false ? { withheld: true } : {}),
    },
    observation,
  );
  return {
    target,
    verdict: compared === undefined ? { passed: true } : { passed: false, detail: compared },
  };
}

/**
 * What one rule's observation is compared against, reduced to the facts a comparison reads.
 *
 * A vector and a scenario assertion ask the same question of the same evaluation, so both hand
 * this one shape to `compareObservation` rather than each deciding how a screen section, a row
 * fold or a value is read.
 */
export interface ObservedRule {
  /** The rule the artifact declares; `undefined` only for a hand-assembled artifact. */
  readonly kind: RuleKind | undefined;
  /** The rule's results, which an item-scoped rule states once per row. */
  readonly results: readonly RuleResult[];
  /**
   * The screen outcome the derived state reports, or `undefined` when the report carries no
   * section. A declared screen's state defaults an absent section to `UNKNOWN`; that default is
   * applied here so the two paths that compare an expectation cannot answer it differently.
   */
  readonly screen: ScreenOutcome | undefined;
  /**
   * Whether the submission withholds this rule's produced value, so a failure must not print it.
   *
   * A writer's result is not the record's to export when access, a redaction or an `onHide`
   * policy keeps it out, and the diagnostic a failed verdict carries is stored in a report beside
   * the digest of that evidence (`publish/verify.ts`). The value is compared either way; only its
   * spelling is withheld.
   */
  readonly withheld?: boolean;
}

/**
 * What the run states instead of the expected observation, or `undefined` when it agrees.
 *
 * One comparator for an embedded vector and a scenario assertion: the row that decided a fold is
 * the one a failure names, a writer's value is compared over every row it produced, and a screen
 * with no reported section reads as the `UNKNOWN` the derived state reports.
 */
export function compareObservation(
  ruleId: string,
  rule: ObservedRule,
  observation: Observation,
): string | undefined {
  switch (observation.kind) {
    case 'outcome': {
      const results = rule.results;
      const folded = andAll(results.map((result) => result.status));
      if (folded === observation.outcome) return undefined;
      // The row whose own result is the folded one decided the answer, so it is the one named.
      const deciding =
        results.find((result) => result.status === folded && result.rowKey !== undefined) ??
        results.find((result) => result.status !== observation.outcome);
      return `expected ${observation.outcome}, observed ${folded}${atRow(deciding)}`;
    }
    case 'screen': {
      const outcome = rule.screen ?? 'UNKNOWN';
      return outcome === observation.outcome
        ? undefined
        : `expected ${observation.outcome}, observed ${outcome}`;
    }
    case 'value': {
      if (rule.kind !== 'compute' && rule.kind !== 'defaultCompute') {
        return `a \`${rule.kind ?? 'unknown'}\` rule states no value`;
      }
      const want = canonicalizeRestricted(observation.value);
      for (const result of rule.results) {
        if (result.status !== 'PASS') {
          return `expected ${want}, observed ${result.status}${atRow(result)}`;
        }
        const observed = canonicalizeRestricted(result.value ?? null);
        if (observed !== want) {
          // The comparison still ran: the verdict is the same answer whether or not the value
          // may be printed. Only the observed spelling changes, because a withheld value must
          // not travel in a detail a report stores.
          const seen = rule.withheld === true ? 'a value the submission withholds' : observed;
          return `expected ${want}, observed ${seen}${atRow(result)}`;
        }
      }
      return undefined;
    }
    default:
      return assertNever(observation);
  }
}

function judgeGateItem(
  facts: ScenarioFacts,
  assertion: Extract<ScenarioAssertion, { kind: 'gateItem' }>,
): Judgement {
  const { ruleId, itemId, observation } = assertion;
  const target: AssertionTarget = { kind: 'gateItem', ruleId, itemId };
  const item = itemOf(facts, ruleId, itemId);
  if (item === undefined) {
    return {
      target,
      verdict: {
        passed: false,
        detail: `the report carries no item \`${itemId}\` for gate \`${ruleId}\``,
      },
    };
  }
  const compared = compareItemObservation(item, observation);
  return {
    target,
    verdict: compared === undefined ? { passed: true } : { passed: false, detail: compared },
  };
}

/**
 * What a gate item states instead of the expected observation, or `undefined` when it agrees.
 *
 * An item decides one outcome and carries no value or screen section, so the other two tags
 * state nothing about it.
 */
function compareItemObservation(
  item: GateItemResult,
  observation: Observation,
): string | undefined {
  switch (observation.kind) {
    case 'outcome':
      return item.status === observation.outcome
        ? undefined
        : `expected ${observation.outcome}, observed ${item.status}`;
    case 'screen':
      return `gate item \`${item.itemId}\` has no screen outcome`;
    case 'value':
      return `gate item \`${item.itemId}\` states no value`;
    default:
      return assertNever(observation);
  }
}

function judgeReady(
  facts: ScenarioFacts,
  assertion: Extract<ScenarioAssertion, { kind: 'ready' }>,
): Judgement {
  return {
    target: { kind: 'ready' },
    verdict:
      facts.state.ready === assertion.expected
        ? { passed: true }
        : {
            passed: false,
            detail: `expected ready ${String(assertion.expected)}, observed ${String(facts.state.ready)}`,
          },
  };
}

function judgeField(
  facts: ScenarioFacts,
  assertion: Extract<
    ScenarioAssertion,
    {
      kind:
        | 'fieldVisible'
        | 'fieldHidden'
        | 'fieldRequired'
        | 'fieldMissingRequired'
        | 'fieldDisabled';
    }
  >,
): Judgement {
  const field = facts.fields.get(assertion.fieldId);
  const target = fieldTarget(assertion);
  if (field === undefined) {
    return {
      target,
      verdict: { passed: false, detail: `the artifact declares no field \`${assertion.fieldId}\`` },
    };
  }
  switch (assertion.kind) {
    case 'fieldVisible':
      return field.visible
        ? { target, verdict: { passed: true } }
        : { target, verdict: { passed: false, detail: `\`${field.fieldId}\` is not visible` } };
    case 'fieldHidden':
      return field.visible
        ? { target, verdict: { passed: false, detail: `\`${field.fieldId}\` is visible` } }
        : { target, verdict: { passed: true } };
    case 'fieldRequired':
      return field.required
        ? { target, verdict: { passed: true } }
        : { target, verdict: { passed: false, detail: `\`${field.fieldId}\` is not required` } };
    case 'fieldDisabled':
      return field.visible && !field.enabled
        ? { target, verdict: { passed: true } }
        : { target, verdict: { passed: false, detail: `\`${field.fieldId}\` is enabled` } };
    case 'fieldMissingRequired':
      return field.missingRequired === 'missing'
        ? { target, verdict: { passed: true } }
        : {
            target,
            verdict: {
              passed: false,
              detail: `\`${field.fieldId}\` is ${field.missingRequired}, not missing`,
            },
          };
    default:
      return assertNever(assertion);
  }
}

function fieldTarget(
  assertion: Extract<
    ScenarioAssertion,
    {
      kind:
        | 'fieldVisible'
        | 'fieldHidden'
        | 'fieldRequired'
        | 'fieldMissingRequired'
        | 'fieldDisabled';
    }
  >,
): AssertionTarget {
  switch (assertion.kind) {
    case 'fieldVisible':
      return { kind: 'fieldVisible', fieldId: assertion.fieldId };
    case 'fieldHidden':
      return { kind: 'fieldHidden', fieldId: assertion.fieldId };
    case 'fieldRequired':
      return { kind: 'fieldRequired', fieldId: assertion.fieldId };
    case 'fieldMissingRequired':
      return { kind: 'fieldMissingRequired', fieldId: assertion.fieldId };
    case 'fieldDisabled':
      return { kind: 'fieldDisabled', fieldId: assertion.fieldId };
    default:
      return assertNever(assertion);
  }
}

function judgeRow(
  facts: ScenarioFacts,
  assertion: Extract<ScenarioAssertion, { kind: 'rowFact' }>,
): Judgement {
  const rows = facts.fields.get(assertion.fieldId)?.rows ?? [];
  const matches = rows.filter((row) => String(row.rowKey) === assertion.rowKeyText);
  const target = (rowKey: string | number): AssertionTarget => ({
    kind: 'rowFact',
    fieldId: assertion.fieldId,
    rowKey,
    fact: assertion.fact,
  });
  if (matches.length !== 1) {
    return {
      target: target(assertion.rowKeyText),
      verdict: {
        passed: false,
        detail:
          matches.length === 0
            ? `\`${assertion.fieldId}\` has no row keyed ${JSON.stringify(assertion.rowKeyText)}`
            : `\`${assertion.fieldId}\` has ${String(matches.length)} rows keyed ${JSON.stringify(assertion.rowKeyText)}, so the key names none of them`,
      },
    };
  }
  const row = matches[0];
  if (row === undefined) throw new Error('a matched row vanished');
  const stated = row[assertion.fact];
  return stated === assertion.expected
    ? { target: target(row.rowKey), verdict: { passed: true } }
    : {
        target: target(row.rowKey),
        verdict: {
          passed: false,
          detail: `expected ${assertion.fact} ${JSON.stringify(assertion.expected)}, observed ${JSON.stringify(stated)} at row ${String(row.rowKey)}`,
        },
      };
}

function judgeComputed(
  facts: ScenarioFacts,
  assertion: Extract<ScenarioAssertion, { kind: 'computed' }>,
): Judgement {
  const target: AssertionTarget = { kind: 'computed', fieldId: assertion.fieldId };
  const writer = writerOf(facts, assertion.fieldId);
  const want = canonicalizeRestricted(assertion.expected);
  if (writer === undefined) {
    return { target, verdict: { passed: false, detail: noSingleWriter(assertion.fieldId, facts) } };
  }
  const results = resultsOf(facts, writer.ruleId);
  const result = results.at(0);
  if (result === undefined || results.length !== 1) {
    return {
      target,
      verdict: { passed: false, detail: `\`${writer.ruleId}\` produced no single value` },
    };
  }
  if (result.status !== 'PASS') {
    return {
      target,
      verdict: { passed: false, detail: `expected ${want}, observed ${result.status}` },
    };
  }
  const observed = canonicalizeRestricted(result.value ?? null);
  if (observed === want) return { target, verdict: { passed: true } };
  // The submission is the one authority for whether the record exports this field, so a field a
  // policy withholds is compared but never spelled: a stored report's gap keeps the verdict, not
  // the value.
  const carried = submissionCarries(facts.compiled, facts.projection, assertion.fieldId);
  return {
    target,
    verdict: {
      passed: false,
      detail: `expected ${want}, observed ${
        carried === false ? 'a value the submission withholds' : observed
      }`,
    },
  };
}

/** Why a field's value is not one writer's answer. */
function noSingleWriter(fieldId: string, facts: ScenarioFacts): string {
  const writers = writersOf(facts, fieldId);
  return writers.length === 0
    ? `\`${fieldId}\` is written by no rule, so it states no computed value`
    : `\`${fieldId}\` is written by ${String(writers.length)} rules, so one value is not its answer`;
}

function judgeGateStatus(
  facts: ScenarioFacts,
  assertion: Extract<ScenarioAssertion, { kind: 'gateStatus' }>,
): Judgement {
  const target: AssertionTarget = { kind: 'gateStatus', ruleId: assertion.ruleId };
  const gate = facts.gates.get(assertion.ruleId);
  if (gate === undefined) {
    return {
      target,
      verdict: { passed: false, detail: `the form has no gate \`${assertion.ruleId}\`` },
    };
  }
  return gate.status === assertion.expected
    ? { target, verdict: { passed: true } }
    : {
        target,
        verdict: {
          passed: false,
          detail: `expected ${assertion.expected}, observed ${gate.status}`,
        },
      };
}

function judgeGateOutcome(
  facts: ScenarioFacts,
  assertion: Extract<ScenarioAssertion, { kind: 'gateOutcome' }>,
): Judgement {
  const target: AssertionTarget = { kind: 'gateOutcome', ruleId: assertion.ruleId };
  const gate = facts.gates.get(assertion.ruleId);
  if (gate === undefined) {
    return {
      target,
      verdict: { passed: false, detail: `the form has no gate \`${assertion.ruleId}\`` },
    };
  }
  return gate.outcome === assertion.expected
    ? { target, verdict: { passed: true } }
    : {
        target,
        verdict: {
          passed: false,
          detail: `expected ${assertion.expected}, observed ${gate.outcome}`,
        },
      };
}

function judgeGateUndeterminedItem(
  facts: ScenarioFacts,
  assertion: Extract<ScenarioAssertion, { kind: 'gateUndeterminedItem' }>,
): Judgement {
  const target: AssertionTarget = {
    kind: 'gateUndeterminedItem',
    ruleId: assertion.ruleId,
    itemId: assertion.itemId,
  };
  const item = itemOf(facts, assertion.ruleId, assertion.itemId);
  if (item === undefined) {
    return {
      target,
      verdict: {
        passed: false,
        detail: `the report carries no item \`${assertion.itemId}\` for gate \`${assertion.ruleId}\``,
      },
    };
  }
  return item.status === 'UNKNOWN' || item.status === 'DEFERRED'
    ? { target, verdict: { passed: true } }
    : {
        target,
        verdict: { passed: false, detail: `item \`${assertion.itemId}\` decided ${item.status}` },
      };
}

function judgeScreenOutcome(
  facts: ScenarioFacts,
  assertion: Extract<ScenarioAssertion, { kind: 'screenOutcome' }>,
): Judgement {
  const target: AssertionTarget = { kind: 'screenOutcome', ruleId: assertion.ruleId };
  const screen = facts.screens.get(assertion.ruleId);
  if (screen === undefined) {
    return {
      target,
      verdict: { passed: false, detail: `the form has no screen \`${assertion.ruleId}\`` },
    };
  }
  return screen.outcome === assertion.expected
    ? { target, verdict: { passed: true } }
    : {
        target,
        verdict: {
          passed: false,
          detail: `expected ${assertion.expected}, observed ${screen.outcome}`,
        },
      };
}

function judgeScreenReason(
  facts: ScenarioFacts,
  assertion: Extract<ScenarioAssertion, { kind: 'screenReason' }>,
): Judgement {
  const target: AssertionTarget = {
    kind: 'screenReason',
    ruleId: assertion.ruleId,
    code: assertion.code,
  };
  const codes = (facts.screens.get(assertion.ruleId)?.reasons ?? []).map((reason) => reason.code);
  return codes.includes(assertion.code)
    ? { target, verdict: { passed: true } }
    : {
        target,
        verdict: {
          passed: false,
          detail: `the screen states ${codes.length === 0 ? 'no reasons' : codes.join(', ')}, not ${assertion.code}`,
        },
      };
}

function judgeExport(
  facts: ScenarioFacts,
  assertion: Extract<
    ScenarioAssertion,
    { kind: 'exportIncludes' | 'exportExcludes' | 'exportValue' }
  >,
): Judgement {
  const target = exportTarget(assertion);
  if (facts.projection.kind === 'refused') {
    return {
      target,
      verdict: {
        passed: false,
        detail: `the submission projection refused with ${facts.projection.code}`,
      },
    };
  }
  const member = projectedMember(facts, assertion.fieldId);
  if (assertion.kind === 'exportIncludes') {
    return member === undefined
      ? {
          target,
          verdict: { passed: false, detail: `the submission carries no \`${assertion.fieldId}\`` },
        }
      : { target, verdict: { passed: true } };
  }
  if (assertion.kind === 'exportExcludes') {
    return member === undefined
      ? { target, verdict: { passed: true } }
      : {
          target,
          verdict: { passed: false, detail: `the submission carries \`${assertion.fieldId}\`` },
        };
  }
  const want = canonicalizeRestricted(assertion.expected);
  if (member === undefined) {
    return { target, verdict: { passed: false, detail: `expected ${want}, observed no value` } };
  }
  const observed = canonicalizeRestricted(member);
  return observed === want
    ? { target, verdict: { passed: true } }
    : { target, verdict: { passed: false, detail: `expected ${want}, observed ${observed}` } };
}

/**
 * The value a submission projection carries for one field, or `undefined` when it carries none.
 *
 * The member is read at the path its declaration nests it at, because a record member travels
 * inside its container's object. A field the artifact does not declare, and one a list carries
 * once per row, has no path a submission states — the run refuses the first when it checks
 * references and the second is refused there for stating no row key.
 */
function projectedMember(facts: ScenarioFacts, fieldId: string): unknown {
  const path = projectionPathOf(facts.compiled, fieldId);
  if (path.kind !== 'path') return undefined;
  let current: unknown = facts.projection.kind === 'values' ? facts.projection.values : {};
  for (const segment of path.path) {
    if (!isRecord(current) || !Object.hasOwn(current, segment)) return undefined;
    current = current[segment];
  }
  return current;
}

function exportTarget(
  assertion: Extract<
    ScenarioAssertion,
    { kind: 'exportIncludes' | 'exportExcludes' | 'exportValue' }
  >,
): AssertionTarget {
  switch (assertion.kind) {
    case 'exportIncludes':
      return { kind: 'exportIncludes', fieldId: assertion.fieldId };
    case 'exportExcludes':
      return { kind: 'exportExcludes', fieldId: assertion.fieldId };
    case 'exportValue':
      return { kind: 'exportValue', fieldId: assertion.fieldId };
    default:
      return assertNever(assertion);
  }
}

function judgeExportRefused(
  facts: ScenarioFacts,
  assertion: Extract<ScenarioAssertion, { kind: 'exportRefused' }>,
): Judgement {
  const target: AssertionTarget = { kind: 'exportRefused', code: assertion.code };
  if (facts.projection.kind === 'values') {
    return { target, verdict: { passed: false, detail: 'the submission projection succeeded' } };
  }
  return facts.projection.code === assertion.code
    ? { target, verdict: { passed: true } }
    : {
        target,
        verdict: {
          passed: false,
          detail: `expected the projection to refuse with ${assertion.code}, observed ${facts.projection.code}`,
        },
      };
}
