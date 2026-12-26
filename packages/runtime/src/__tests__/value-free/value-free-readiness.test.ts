import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { valueFreeReadiness } from '@azx-pbc/axiom-runtime';
import type {
  FormBlocker,
  FormSkippedCheck,
  FormUndeterminedCheck,
  Readiness,
  ValueFreeBlocker,
  ValueFreeSkippedCheck,
  ValueFreeUndeterminedCheck,
} from '@azx-pbc/axiom-runtime';

/**
 * The value-free readiness projection is a closed allowlist, not a sanitizer to re-check.
 *
 * `Readiness` exists for in-form rendering, so its blockers and checks carry the record's
 * values: message parameters, held values, row keys and names, suggestions, option codes,
 * source text, gate field lists and screen reasons. A host that logs readiness or returns
 * blocker diagnostics across a trust boundary needs none of those, and `valueFreeReadiness`
 * exists so the host never hand-rolls a sanitizer that drifts when a blocker arm is added.
 *
 * These tables walk every arm of `FormBlocker`, `FormUndeterminedCheck` and
 * `FormSkippedCheck` and hold a distinct sentinel in every member the projection must drop,
 * so a leaked value names its own arm. The kept members are fixed constants, so the expected
 * projection is exact: an arm that starts carrying a value without dropping it, or an absent
 * optional member that reappears as `undefined`, fails `toStrictEqual`.
 */

/** Fixed constants for the members every projection keeps. */
const KEPT = {
  ruleId: 'r_keep',
  fieldId: 'f_keep',
  messageKey: 'MK_KEEP',
  gateId: 'g_keep',
  itemId: 'i_keep',
  screenId: 's_keep',
  bound: 'maxItems',
  count: 1,
  limit: 2,
  scaleLimit: 2,
  scale: 3,
  expected: 3,
  actual: 1,
  reason: 'ceiling',
  ceiling: 99,
  outcome: 'SCREEN_FAIL',
  cause: 'deferred',
} as const;

/** A readiness holding one arm, as the projection's only blocker or check. */
function readinessOf(
  blockers: readonly FormBlocker[],
  checks?: {
    readonly undetermined?: readonly FormUndeterminedCheck[];
    readonly skipped?: readonly FormSkippedCheck[];
  },
): Readiness {
  return {
    verdict: 'BLOCKED',
    ready: false,
    hasDeferredChecks: false,
    blockers,
    undeterminedChecks: checks?.undetermined ?? [],
    skippedChecks: checks?.skipped ?? [],
  };
}

/** Deep-clones a readiness so a projection can prove it left the input untouched. */
function snapshotOf(readiness: Readiness): Readiness {
  return structuredClone(readiness);
}

describe('every blocker arm projects onto the allowlist', () => {
  interface Case {
    readonly name: string;
    readonly blocker: FormBlocker;
    readonly expected: ValueFreeBlocker;
    /** Every distinct value the fixture holds in a member the projection must drop. */
    readonly sentinels: readonly string[];
  }

  const CASES: readonly Case[] = [
    {
      name: 'rule drops row keys, parameters, withholding and suggestions',
      blocker: {
        kind: 'rule',
        ruleId: KEPT.ruleId,
        fieldId: KEPT.fieldId,
        rowKey: 'SENTINEL-rule-rowKey',
        messageKey: KEPT.messageKey,
        params: { p: 'SENTINEL-rule-params' },
        paramsWithheld: true,
        suggestions: [{ labelKey: 'SENTINEL-rule-suggestions', operations: [] }],
      },
      expected: {
        kind: 'rule',
        ruleId: KEPT.ruleId,
        fieldId: KEPT.fieldId,
        messageKey: KEPT.messageKey,
      },
      sentinels: ['SENTINEL-rule-rowKey', 'SENTINEL-rule-params', 'SENTINEL-rule-suggestions'],
    },
    {
      name: 'required drops row keys, names and parameters',
      blocker: {
        kind: 'required',
        fieldId: KEPT.fieldId,
        rowKey: 'SENTINEL-required-rowKey',
        rowName: 'SENTINEL-required-rowName',
        messageKey: KEPT.messageKey,
        params: { p: 'SENTINEL-required-params' },
        paramsWithheld: true,
      },
      expected: { kind: 'required', fieldId: KEPT.fieldId, messageKey: KEPT.messageKey },
      sentinels: [
        'SENTINEL-required-rowKey',
        'SENTINEL-required-rowName',
        'SENTINEL-required-params',
      ],
    },
    {
      name: 'gate drops parameters and the field list the item read',
      blocker: {
        kind: 'gate',
        gateId: KEPT.gateId,
        itemId: KEPT.itemId,
        messageKey: KEPT.messageKey,
        params: { p: 'SENTINEL-gate-params' },
        paramsWithheld: true,
        fields: [{ fieldId: 'SENTINEL-gate-fields' }],
      },
      expected: {
        kind: 'gate',
        gateId: KEPT.gateId,
        itemId: KEPT.itemId,
        messageKey: KEPT.messageKey,
      },
      sentinels: ['SENTINEL-gate-params', 'SENTINEL-gate-fields'],
    },
    {
      name: 'cardinality keeps only the count and the limit',
      blocker: {
        kind: 'cardinality',
        fieldId: KEPT.fieldId,
        bound: KEPT.bound,
        count: KEPT.count,
        limit: KEPT.limit,
      },
      expected: {
        kind: 'cardinality',
        fieldId: KEPT.fieldId,
        bound: KEPT.bound,
        count: KEPT.count,
        limit: KEPT.limit,
      },
      sentinels: [],
    },
    {
      name: 'scale drops the held decimal text and the row key',
      blocker: {
        kind: 'scale',
        fieldId: KEPT.fieldId,
        member: 'maxScale',
        limit: KEPT.scaleLimit,
        scale: KEPT.scale,
        value: 'SENTINEL-scale-value',
        messageKey: KEPT.messageKey,
        rowKey: 'SENTINEL-scale-rowKey',
      },
      expected: {
        kind: 'scale',
        fieldId: KEPT.fieldId,
        member: 'maxScale',
        limit: KEPT.scaleLimit,
        scale: KEPT.scale,
        messageKey: KEPT.messageKey,
      },
      sentinels: ['SENTINEL-scale-value', 'SENTINEL-scale-rowKey'],
    },
    {
      name: 'media accept drops the captured mime and the row key',
      blocker: {
        kind: 'media',
        fieldId: KEPT.fieldId,
        member: 'accept',
        limit: ['image/png'],
        value: 'SENTINEL-media-accept-value',
        index: 1,
        rowKey: 'SENTINEL-media-accept-rowKey',
      },
      expected: {
        kind: 'media',
        fieldId: KEPT.fieldId,
        member: 'accept',
        limit: ['image/png'],
        index: 1,
      },
      sentinels: ['SENTINEL-media-accept-value', 'SENTINEL-media-accept-rowKey'],
    },
    {
      name: 'media minBytes drops the captured byte size and the row key',
      blocker: {
        kind: 'media',
        fieldId: KEPT.fieldId,
        member: 'minBytes',
        limit: 1024,
        value: 5,
        index: 0,
        rowKey: 'SENTINEL-media-minBytes-rowKey',
      },
      expected: {
        kind: 'media',
        fieldId: KEPT.fieldId,
        member: 'minBytes',
        limit: 1024,
        index: 0,
      },
      sentinels: ['SENTINEL-media-minBytes-rowKey'],
    },
    {
      name: 'media maxBytes keeps the byte bound and drops the captured size',
      blocker: {
        kind: 'media',
        fieldId: KEPT.fieldId,
        member: 'maxBytes',
        limit: 2048,
        value: 9,
        rowKey: 'SENTINEL-media-maxBytes-rowKey',
      },
      expected: { kind: 'media', fieldId: KEPT.fieldId, member: 'maxBytes', limit: 2048 },
      sentinels: ['SENTINEL-media-maxBytes-rowKey'],
    },
    {
      name: 'rowCount drops the authored source expression',
      blocker: {
        kind: 'rowCount',
        fieldId: KEPT.fieldId,
        expected: KEPT.expected,
        actual: KEPT.actual,
        source: 'SENTINEL-rowCount-source',
        reason: KEPT.reason,
        ceiling: KEPT.ceiling,
      },
      expected: {
        kind: 'rowCount',
        fieldId: KEPT.fieldId,
        expected: KEPT.expected,
        actual: KEPT.actual,
        reason: KEPT.reason,
        ceiling: KEPT.ceiling,
      },
      sentinels: ['SENTINEL-rowCount-source'],
    },
    {
      name: 'invalidOption drops the held value, the refused path and the row key',
      blocker: {
        kind: 'invalidOption',
        fieldId: KEPT.fieldId,
        value: 'SENTINEL-invalidOption-value',
        path: 'SENTINEL-invalidOption-path',
        rowKey: 'SENTINEL-invalidOption-rowKey',
      },
      expected: { kind: 'invalidOption', fieldId: KEPT.fieldId },
      sentinels: [
        'SENTINEL-invalidOption-value',
        'SENTINEL-invalidOption-path',
        'SENTINEL-invalidOption-rowKey',
      ],
    },
    {
      name: 'screen drops the parameters and the structured reasons',
      blocker: {
        kind: 'screen',
        screenId: KEPT.screenId,
        outcome: KEPT.outcome,
        messageKey: KEPT.messageKey,
        params: { p: 'SENTINEL-screen-params' },
        paramsWithheld: true,
        reasons: [
          { code: 'SENTINEL-screen-reason-code', messageKey: 'SENTINEL-screen-reason-key' },
        ],
      },
      expected: {
        kind: 'screen',
        screenId: KEPT.screenId,
        outcome: KEPT.outcome,
        messageKey: KEPT.messageKey,
      },
      sentinels: [
        'SENTINEL-screen-params',
        'SENTINEL-screen-reason-code',
        'SENTINEL-screen-reason-key',
      ],
    },
    {
      name: 'unavailableOption drops the held code, its parameters and the alternatives',
      blocker: {
        kind: 'unavailableOption',
        fieldId: KEPT.fieldId,
        rowKey: 'SENTINEL-unavailable-rowKey',
        code: 'SENTINEL-unavailable-code',
        messageKey: KEPT.messageKey,
        params: { p: 'SENTINEL-unavailable-params' },
        paramsWithheld: true,
        suggestions: [{ labelKey: 'SENTINEL-unavailable-suggestions', operations: [] }],
      },
      expected: { kind: 'unavailableOption', fieldId: KEPT.fieldId, messageKey: KEPT.messageKey },
      sentinels: [
        'SENTINEL-unavailable-rowKey',
        'SENTINEL-unavailable-code',
        'SENTINEL-unavailable-params',
        'SENTINEL-unavailable-suggestions',
      ],
    },
  ];

  for (const { name, blocker, expected, sentinels } of CASES) {
    it(`${name}`, () => {
      const input = readinessOf([blocker]);
      const before = snapshotOf(input);
      const projected = valueFreeReadiness(input);

      expect(projected.blockers).toStrictEqual([expected]);
      expect(JSON.parse(JSON.stringify(projected))).toStrictEqual({
        verdict: 'BLOCKED',
        ready: false,
        hasDeferredChecks: false,
        blockers: [expected],
        undeterminedChecks: [],
        skippedChecks: [],
      });
      for (const sentinel of sentinels) {
        expect(JSON.stringify(projected)).not.toContain(sentinel);
      }
      expect(input).toEqual(before);
    });
  }
});

describe('every undetermined and skipped arm projects onto the allowlist', () => {
  interface Case {
    readonly name: string;
    readonly undetermined?: FormUndeterminedCheck;
    readonly skipped?: FormSkippedCheck;
    readonly expectedUndetermined?: ValueFreeUndeterminedCheck;
    readonly expectedSkipped?: ValueFreeSkippedCheck;
    readonly sentinels: readonly string[];
  }

  const CASES: readonly Case[] = [
    {
      name: 'rule drops the row key and the parameters',
      undetermined: {
        kind: 'rule',
        ruleId: KEPT.ruleId,
        fieldId: KEPT.fieldId,
        rowKey: 'SENTINEL-und-rule-rowKey',
        messageKey: KEPT.messageKey,
        params: { p: 'SENTINEL-und-rule-params' },
        paramsWithheld: true,
      },
      expectedUndetermined: {
        kind: 'rule',
        ruleId: KEPT.ruleId,
        fieldId: KEPT.fieldId,
        messageKey: KEPT.messageKey,
      },
      sentinels: ['SENTINEL-und-rule-rowKey', 'SENTINEL-und-rule-params'],
    },
    {
      name: 'required drops the row key and the parameters',
      undetermined: {
        kind: 'required',
        fieldId: KEPT.fieldId,
        rowKey: 'SENTINEL-und-required-rowKey',
        messageKey: KEPT.messageKey,
        params: { p: 'SENTINEL-und-required-params' },
        paramsWithheld: true,
      },
      expectedUndetermined: {
        kind: 'required',
        fieldId: KEPT.fieldId,
        messageKey: KEPT.messageKey,
      },
      sentinels: ['SENTINEL-und-required-rowKey', 'SENTINEL-und-required-params'],
    },
    {
      name: 'screen drops the parameters',
      undetermined: {
        kind: 'screen',
        screenId: KEPT.screenId,
        messageKey: KEPT.messageKey,
        params: { p: 'SENTINEL-und-screen-params' },
        paramsWithheld: true,
      },
      expectedUndetermined: {
        kind: 'screen',
        screenId: KEPT.screenId,
        messageKey: KEPT.messageKey,
      },
      sentinels: ['SENTINEL-und-screen-params'],
    },
    {
      name: 'gate keeps the gate and item ids',
      undetermined: { kind: 'gate', gateId: KEPT.gateId, itemId: KEPT.itemId },
      expectedUndetermined: { kind: 'gate', gateId: KEPT.gateId, itemId: KEPT.itemId },
      sentinels: [],
    },
    {
      name: 'unavailableOption drops the held code, its label key and the row key',
      undetermined: {
        kind: 'unavailableOption',
        fieldId: KEPT.fieldId,
        rowKey: 'SENTINEL-und-unavailable-rowKey',
        code: 'SENTINEL-und-unavailable-code',
        labelKey: 'SENTINEL-und-unavailable-labelKey',
        cause: KEPT.cause,
      },
      expectedUndetermined: { kind: 'unavailableOption', fieldId: KEPT.fieldId, cause: KEPT.cause },
      sentinels: [
        'SENTINEL-und-unavailable-rowKey',
        'SENTINEL-und-unavailable-code',
        'SENTINEL-und-unavailable-labelKey',
      ],
    },
    {
      name: 'skipped rule drops the row key',
      skipped: {
        kind: 'rule',
        ruleId: KEPT.ruleId,
        fieldId: KEPT.fieldId,
        rowKey: 'SENTINEL-skip-rule-rowKey',
      },
      expectedSkipped: { kind: 'rule', ruleId: KEPT.ruleId, fieldId: KEPT.fieldId },
      sentinels: ['SENTINEL-skip-rule-rowKey'],
    },
    {
      name: 'skipped screen keeps the screen id',
      skipped: { kind: 'screen', screenId: KEPT.screenId },
      expectedSkipped: { kind: 'screen', screenId: KEPT.screenId },
      sentinels: [],
    },
    {
      name: 'skipped gate keeps the gate and item ids',
      skipped: { kind: 'gate', gateId: KEPT.gateId, itemId: KEPT.itemId },
      expectedSkipped: { kind: 'gate', gateId: KEPT.gateId, itemId: KEPT.itemId },
      sentinels: [],
    },
  ];

  for (const {
    name,
    undetermined,
    skipped,
    expectedUndetermined,
    expectedSkipped,
    sentinels,
  } of CASES) {
    it(`${name}`, () => {
      const input = readinessOf([], {
        undetermined: undetermined === undefined ? [] : [undetermined],
        skipped: skipped === undefined ? [] : [skipped],
      });
      const before = snapshotOf(input);
      const projected = valueFreeReadiness(input);

      expect(projected.undeterminedChecks).toStrictEqual(
        expectedUndetermined === undefined ? [] : [expectedUndetermined],
      );
      expect(projected.skippedChecks).toStrictEqual(
        expectedSkipped === undefined ? [] : [expectedSkipped],
      );
      for (const sentinel of sentinels) {
        expect(JSON.stringify(projected)).not.toContain(sentinel);
      }
      expect(input).toEqual(before);
    });
  }
});

/**
 * A readiness that holds `leak` in every member the projection must drop, across every arm at
 * once, with the kept members at their fixed constants. The projection of this readiness is
 * therefore the same object whatever the leak is, which is exactly the allowlist promise.
 */
function readinessHoldingLeaks(leak: string): Readiness {
  return {
    verdict: 'BLOCKED',
    ready: false,
    hasDeferredChecks: false,
    blockers: [
      {
        kind: 'rule',
        ruleId: KEPT.ruleId,
        fieldId: KEPT.fieldId,
        rowKey: leak,
        messageKey: KEPT.messageKey,
        params: { p: leak },
        paramsWithheld: true,
        suggestions: [
          {
            labelKey: leak,
            operations: [{ kind: 'value', ref: { fieldId: leak }, value: leak }],
          },
        ],
      },
      {
        kind: 'required',
        fieldId: KEPT.fieldId,
        rowKey: leak,
        rowName: leak,
        messageKey: KEPT.messageKey,
        params: { p: leak },
        paramsWithheld: true,
      },
      {
        kind: 'gate',
        gateId: KEPT.gateId,
        itemId: KEPT.itemId,
        messageKey: KEPT.messageKey,
        params: { p: leak },
        paramsWithheld: true,
        fields: [{ fieldId: leak }],
      },
      {
        kind: 'scale',
        fieldId: KEPT.fieldId,
        member: 'maxScale',
        limit: KEPT.scaleLimit,
        scale: KEPT.scale,
        value: leak,
        messageKey: KEPT.messageKey,
        rowKey: leak,
      },
      {
        kind: 'media',
        fieldId: KEPT.fieldId,
        member: 'accept',
        limit: ['image/png'],
        value: leak,
        index: 1,
        rowKey: leak,
      },
      {
        kind: 'media',
        fieldId: KEPT.fieldId,
        member: 'maxBytes',
        limit: KEPT.limit,
        value: 9,
        rowKey: leak,
      },
      {
        kind: 'rowCount',
        fieldId: KEPT.fieldId,
        expected: KEPT.expected,
        actual: KEPT.actual,
        source: leak,
        reason: KEPT.reason,
        ceiling: KEPT.ceiling,
      },
      {
        kind: 'invalidOption',
        fieldId: KEPT.fieldId,
        value: leak,
        path: leak,
        rowKey: leak,
      },
      {
        kind: 'screen',
        screenId: KEPT.screenId,
        outcome: KEPT.outcome,
        messageKey: KEPT.messageKey,
        params: { p: leak },
        paramsWithheld: true,
        reasons: [{ code: leak, messageKey: leak }],
      },
      {
        kind: 'unavailableOption',
        fieldId: KEPT.fieldId,
        rowKey: leak,
        code: leak,
        messageKey: KEPT.messageKey,
        params: { p: leak },
        paramsWithheld: true,
        suggestions: [{ labelKey: leak, operations: [] }],
      },
    ],
    undeterminedChecks: [
      {
        kind: 'rule',
        ruleId: KEPT.ruleId,
        fieldId: KEPT.fieldId,
        rowKey: leak,
        messageKey: KEPT.messageKey,
        params: { p: leak },
        paramsWithheld: true,
      },
      {
        kind: 'required',
        fieldId: KEPT.fieldId,
        rowKey: leak,
        messageKey: KEPT.messageKey,
        params: { p: leak },
        paramsWithheld: true,
      },
      {
        kind: 'screen',
        screenId: KEPT.screenId,
        messageKey: KEPT.messageKey,
        params: { p: leak },
        paramsWithheld: true,
      },
      { kind: 'gate', gateId: KEPT.gateId, itemId: KEPT.itemId },
      {
        kind: 'unavailableOption',
        fieldId: KEPT.fieldId,
        rowKey: leak,
        code: leak,
        labelKey: leak,
        cause: KEPT.cause,
      },
    ],
    skippedChecks: [
      { kind: 'rule', ruleId: KEPT.ruleId, fieldId: KEPT.fieldId, rowKey: leak },
      { kind: 'screen', screenId: KEPT.screenId },
      { kind: 'gate', gateId: KEPT.gateId, itemId: KEPT.itemId },
    ],
  };
}

/** The projection of the leak-holding readiness for one leak, as the property's comparison base. */
const BASELINE = valueFreeReadiness(readinessHoldingLeaks('baseline-leak'));

describe('the projection is a closed allowlist', () => {
  it('keeps no arbitrary value placed in a dropped field, whatever it holds', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 32, unit: 'binary' }), (leak) => {
        expect(valueFreeReadiness(readinessHoldingLeaks(leak))).toStrictEqual(BASELINE);
      }),
      { numRuns: 200 },
    );
  });

  it('shares no reference with the readiness it projected', () => {
    const input = readinessHoldingLeaks('reference-leak');
    const projected = valueFreeReadiness(input);
    expect(projected.blockers).not.toBe(input.blockers);
    expect(projected.undeterminedChecks).not.toBe(input.undeterminedChecks);
    expect(projected.skippedChecks).not.toBe(input.skippedChecks);
    for (let i = 0; i < projected.blockers.length; i += 1) {
      expect(projected.blockers[i]).not.toBe(input.blockers[i]);
    }
    // The accepted-type list is copied, so trimming or replacing a member of the projection
    // cannot reach back into the readiness answer the host still renders from.
    const accept = projected.blockers.find(
      (blocker) => blocker.kind === 'media' && blocker.member === 'accept',
    );
    const acceptInput = input.blockers.find(
      (blocker) => blocker.kind === 'media' && blocker.member === 'accept',
    );
    expect(accept).toBeDefined();
    expect(acceptInput).toBeDefined();
    if (
      accept !== undefined &&
      acceptInput !== undefined &&
      accept.kind === 'media' &&
      accept.member === 'accept'
    ) {
      expect(accept.limit).not.toBe(acceptInput.limit);
    }
  });

  it('keeps the verdict, the readiness predicate and the deferred handoff flag', () => {
    const input: Readiness = {
      verdict: 'SUBMIT',
      ready: true,
      hasDeferredChecks: true,
      blockers: [],
      undeterminedChecks: [],
      skippedChecks: [],
    };
    expect(valueFreeReadiness(input)).toStrictEqual({
      verdict: 'SUBMIT',
      ready: true,
      hasDeferredChecks: true,
      blockers: [],
      undeterminedChecks: [],
      skippedChecks: [],
    });
  });
});
