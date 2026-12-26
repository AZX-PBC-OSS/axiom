import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  createEngine,
  deriveFormState,
  describeFormState,
  evaluate,
  evaluateExpr,
  evaluateForm,
  evaluateGate,
  evaluatePresentation,
  evaluateReadiness,
  evaluateSubmission,
  explain,
  exportSubmission,
  findUnattestedWriteOnly,
  gateInputHash,
  gateInputHashOrNone,
  projectSubmission,
  submissionVerdict,
  tryDescribeFormState,
  tryEvaluateGate,
  tryEvaluateSubmission,
  tryExportSubmission,
  tryProjectSubmission,
} from '@azx-pbc/axiom-runtime';
import { describeArtifact } from '@azx-pbc/axiom-runtime/describe';
import { evaluateAllNaive } from '@azx-pbc/axiom-runtime/testing';
import type { CompiledSchema, FormSnapshot, SubmissionSnapshot } from '@azx-pbc/axiom-runtime';

/**
 * The artifact receipt every entry checks, so a foreign or future artifact is refused rather
 * than evaluated as v1.
 *
 * The type is erased at run time: a host that rehydrated a stored artifact with a cast, or that
 * kept one compiled by a later Expr version, would otherwise get a verdict about a document the
 * runtime does not implement. A `validate` rule whose expression changed meaning between
 * versions decides the wrong thing, and the report cannot say so — so the entry refuses.
 */

function artifact(): Record<string, unknown> {
  return {
    schemaId: 'test_receipt',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' }],
    rules: [
      {
        ruleId: 'r_amount',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_amount',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'validate.amount',
        expr: { kind: 'literal', domain: 'boolean', value: true },
      },
    ],
  };
}

/** The artifact as a value the entry's parameter type accepts, which is what a cast produces. */
function asArtifact(value: Record<string, unknown>): CompiledSchema {
  return value as unknown as CompiledSchema;
}

const VALID_INPUT = { values: { f_amount: '1' } };
const VALID_ARTIFACT = asArtifact(artifact());
const VALID_FORM_SNAPSHOT: FormSnapshot = evaluateForm(VALID_ARTIFACT, VALID_INPUT);
const VALID_REPORT = evaluate(VALID_ARTIFACT, VALID_INPUT);
const VALID_SUBMISSION_SNAPSHOT: SubmissionSnapshot = {
  report: VALID_REPORT,
  access: VALID_FORM_SNAPSHOT.access.snapshotAccess(),
  window: VALID_FORM_SNAPSHOT.access,
};

function receiptEntries(compiled: CompiledSchema): readonly (() => unknown)[] {
  return [
    () => evaluate(compiled, VALID_INPUT),
    () => evaluateReadiness(compiled, VALID_INPUT),
    () => explain(compiled, VALID_INPUT),
    () => evaluateGate(compiled, VALID_INPUT),
    () => tryEvaluateGate(compiled, VALID_INPUT),
    () => gateInputHash(compiled, VALID_INPUT, {}, VALID_REPORT, 'r_amount'),
    () => gateInputHashOrNone(compiled, VALID_INPUT, {}, VALID_REPORT, 'r_amount'),
    () => evaluateSubmission(compiled, VALID_INPUT),
    () => tryEvaluateSubmission(compiled, VALID_INPUT),
    () => submissionVerdict(compiled, VALID_INPUT),
    () => exportSubmission(compiled, VALID_INPUT),
    () => tryExportSubmission(compiled, VALID_INPUT),
    () => projectSubmission(compiled, VALID_INPUT, VALID_SUBMISSION_SNAPSHOT),
    () => tryProjectSubmission(compiled, VALID_INPUT, VALID_SUBMISSION_SNAPSHOT),
    () => findUnattestedWriteOnly(compiled, VALID_INPUT),
    () => evaluatePresentation(compiled, { values: {} }),
    () => evaluateForm(compiled, VALID_INPUT),
    () => describeFormState(compiled, VALID_INPUT),
    () => tryDescribeFormState(compiled, VALID_INPUT),
    () => deriveFormState(compiled, VALID_FORM_SNAPSHOT),
    () => evaluateAllNaive(compiled, VALID_INPUT),
    () => describeArtifact(compiled),
    () => createEngine(compiled, { input: VALID_INPUT }),
  ];
}

describe('the artifact receipt', () => {
  it('admits the artifact this runtime implements', () => {
    const report = evaluate(asArtifact(artifact()), { values: { f_amount: '1' } });
    expect(report.rules.map((rule) => rule.status)).toEqual(['PASS']);
  });

  it('admits a target that names one of the two tiers, and refuses the pairing it states', () => {
    // A client artifact cannot be evaluated while the host states the server tier: its
    // server-tier rules are stubs, so the entry refuses instead of crediting them.
    const device = { ...artifact(), target: 'client' };
    for (const entry of [
      () => evaluate(asArtifact(device), { values: { f_amount: '1' } }, { tier: 'server' }),
      () => explain(asArtifact(device), { values: { f_amount: '1' } }, { tier: 'server' }),
      () => evaluateGate(asArtifact(device), { values: { f_amount: '1' } }, { tier: 'server' }),
      () =>
        evaluateSubmission(asArtifact(device), { values: { f_amount: '1' } }, { tier: 'server' }),
      () => exportSubmission(asArtifact(device), { values: { f_amount: '1' } }, { tier: 'server' }),
      () =>
        evaluatePresentation(asArtifact(device), { values: { f_amount: '1' } }, { tier: 'server' }),
      () => evaluateForm(asArtifact(device), { values: { f_amount: '1' } }, { tier: 'server' }),
      () =>
        describeFormState(asArtifact(device), { values: { f_amount: '1' } }, { tier: 'server' }),
      () => evaluateAllNaive(asArtifact(device), { values: { f_amount: '1' } }, { tier: 'server' }),
      () =>
        createEngine(asArtifact(device), {
          input: { values: { f_amount: '1' } },
          env: { tier: 'server' },
        }),
    ]) {
      expect(entry).toThrow(/client artifact cannot be evaluated at the server tier/);
      let caught: unknown;
      try {
        entry();
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(AxiomError);
      if (caught instanceof AxiomError) {
        expect(caught.code).toBe('CLIENT_ARTIFACT_AT_SERVER_TIER');
        expect(caught.path).toBe('$.target');
      }
    }
    // The same artifact at the tier it was compiled for evaluates.
    const report = evaluate(asArtifact(device), { values: { f_amount: '1' } }, { tier: 'client' });
    expect(report.rules.map((rule) => rule.status)).toEqual(['PASS']);
  });

  it.each([
    ['a future Expr version', { exprVersion: 2 }],
    ['a missing Expr version', { exprVersion: undefined }],
    ['a missing schemaId', { schemaId: undefined }],
    ['a non-integer schemaVersion', { schemaVersion: '1' }],
    ['a missing field list', { fields: undefined }],
    ['a misspelled target', { target: 'Client' }],
    ['a numeric target', { target: 1 }],
    ['a misspelled onHide', { onHide: 'exclud' }],
  ])('refuses %s before evaluating anything', (_label, patch) => {
    const broken = { ...artifact(), ...patch };
    for (const entry of receiptEntries(asArtifact(broken))) {
      expect(entry).toThrow(TypeError);
      expect(entry).toThrow(/Axiom: the artifact/);
    }
  });

  it('refuses a non-object and an array with the same words', () => {
    expect(() =>
      evaluate(asArtifact([] as unknown as Record<string, unknown>), { values: {} }),
    ).toThrow(/Axiom: the artifact is not an object/);
    expect(() =>
      evaluate(asArtifact(null as unknown as Record<string, unknown>), { values: {} }),
    ).toThrow(/Axiom: the artifact is not an object/);
  });

  it('refuses a standalone expression of another Expr version', () => {
    const expression = {
      exprVersion: 2,
      expr: { kind: 'literal', domain: 'boolean', value: true },
      declarations: {},
    };
    expect(() => evaluateExpr(expression as never, { values: {} })).toThrow(
      /Axiom: the expression states exprVersion 2/,
    );
  });

  it('admits a standalone expression of this version', () => {
    const expression = {
      exprVersion: 1,
      expr: { kind: 'literal', domain: 'boolean', value: true },
      declarations: {},
    };
    const evaluation = evaluateExpr(expression as never, { values: {} });
    expect(evaluation.kind).toBe('outcome');
  });
});

/** The literal an expression's tree is, where a case only exercises the receipts around it. */
const LITERAL = { kind: 'literal', domain: 'boolean', value: true };

/**
 * The receipt's other half: the members each entry walks *before* it decides anything. A member
 * whose shape is wrong used to fail inside the evaluator with `rules.map is not a function` or
 * `Cannot read properties of null` — a message that names neither the member nor the artifact,
 * and one a host cannot tell from a defect in the record it evaluated. `fields` was worse
 * behaved still: a list holding a number made the declaration vanish, and the rule written
 * against that field reported `PASS`.
 *
 * Each message names the member and what the runtime reads, and never quotes a member's
 * structure: a refusal that prints a structure can print a hidden one.
 */
describe('the receipt names the member a rehydrated artifact broke', () => {
  it.each([
    ['rules stated as text', { rules: 'nope' }, /states rules as "nope"/],
    ['rules holding null', { rules: [null] }, /states a rule entry that is null/],
    ['layout stated as text', { layout: 'nope' }, /states layout as "nope"/],
    ['datasets stated as a number', { datasets: 7 }, /states datasets as 7/],
    ['a field entry that is a number', { fields: [7] }, /states a field entry that is 7/],
    ['onHide outside the two policies', { onHide: 'exclud' }, /states onHide "exclud"/],
  ])('refuses %s before evaluating anything', (_label, patch, pattern) => {
    for (const entry of receiptEntries(asArtifact({ ...artifact(), ...patch }))) {
      expect(entry).toThrow(TypeError);
      expect(entry).toThrow(pattern);
    }
  });

  it('says the version is missing instead of spelling undefined', () => {
    // `the artifact states exprVersion undefined` reads as a value the document carried, when
    // the fact is that it carried none.
    expect(() =>
      evaluate(asArtifact({ ...artifact(), exprVersion: undefined }), { values: {} }),
    ).toThrow('Axiom: the artifact states no exprVersion; this runtime implements 1');
  });

  it('keeps a string version visible when it refuses one', () => {
    expect(() => evaluate(asArtifact({ ...artifact(), exprVersion: '2' }), { values: {} })).toThrow(
      'Axiom: the artifact states exprVersion "2"; this runtime implements 1',
    );
  });

  it.each([
    ['no expression tree', { exprVersion: 1, declarations: {} }],
    ['a tree stated as text', { exprVersion: 1, declarations: {}, expr: 'nope' }],
    [
      'a field declaration list stated as text',
      { exprVersion: 1, declarations: { fields: 'nope' }, expr: LITERAL },
    ],
    [
      'a context declaration stated as text',
      { exprVersion: 1, declarations: { context: 'nope' }, expr: LITERAL },
    ],
    [
      'a context root list stated as text',
      { exprVersion: 1, declarations: { context: { roots: 'nope' } }, expr: LITERAL },
    ],
    [
      'a schemaVersion stated as text',
      { exprVersion: 1, declarations: { schemaVersion: 'one' }, expr: LITERAL },
    ],
  ])('refuses a compiled expression with %s', (_label, expression) => {
    expect(() => evaluateExpr(expression as never, { values: {} })).toThrow(
      /Axiom: the compiled expression/,
    );
  });

  it.each([
    ['context stated as text', { context: 'nope' }],
    ['context missing roots', { context: {} }],
    ['context.roots stated as text', { context: { roots: 'nope' } }],
    ['a context root entry that is null', { context: { roots: [null] } }],
    ['a context root entry with non-string path', { context: { roots: [{ path: 7 }] } }],
  ])('refuses a malformed artifact context declaration (%s) at the receipt', (_label, patch) => {
    const broken = asArtifact({ ...artifact(), ...patch });
    for (const entry of receiptEntries(broken)) {
      expect(entry).toThrow(TypeError);
      expect(entry).toThrow(/Axiom: the artifact/);
    }
  });

  it.each([
    ['context missing roots', { exprVersion: 1, declarations: { context: {} }, expr: LITERAL }],
    [
      'a context root entry that is null',
      { exprVersion: 1, declarations: { context: { roots: [null] } }, expr: LITERAL },
    ],
    [
      'a context root entry missing path',
      { exprVersion: 1, declarations: { context: { roots: [{}] } }, expr: LITERAL },
    ],
    [
      'a context root entry with non-string path',
      { exprVersion: 1, declarations: { context: { roots: [{ path: 7 }] } }, expr: LITERAL },
    ],
  ])(
    'refuses a compiled expression with malformed context declaration (%s)',
    (_label, expression) => {
      expect(() => evaluateExpr(expression as never, { values: {} })).toThrow(TypeError);
      expect(() => evaluateExpr(expression as never, { values: {} })).toThrow(
        /Axiom: the compiled expression/,
      );
    },
  );

  it('refuses an accessor context whose getter and setter are both absent', () => {
    const withAccessor: Record<string, unknown> = { ...artifact() };
    // JS accepts this accessor descriptor; the library type excludes it under exact optionals.
    const descriptor = { enumerable: true, get: undefined } as unknown as PropertyDescriptor;
    Object.defineProperty(withAccessor, 'context', descriptor);
    expect(() => evaluate(asArtifact(withAccessor), VALID_INPUT)).toThrow(
      /Axiom: the artifact states context through an accessor or inherited member/,
    );

    const declarations: Record<string, unknown> = {};
    Object.defineProperty(declarations, 'context', descriptor);
    expect(() =>
      evaluateExpr({ exprVersion: 1, declarations, expr: LITERAL } as never, { values: {} }),
    ).toThrow(/Axiom: the compiled expression states declarations\.context/);
  });

  it('refuses an accessor context or accessor context.roots at the artifact receipt without invoking getters', () => {
    let invoked = false;
    const throwing = (): never => {
      invoked = true;
      throw new Error('the receipt invoked an accessor');
    };
    const withContextGetter: Record<string, unknown> = { ...artifact() };
    Object.defineProperty(withContextGetter, 'context', {
      enumerable: true,
      get: throwing,
    });
    for (const entry of receiptEntries(asArtifact(withContextGetter))) {
      expect(entry).toThrow(TypeError);
      expect(entry).toThrow(/Axiom: the artifact/);
    }
    expect(invoked).toBe(false);

    const contextWithRootsGetter: Record<string, unknown> = {};
    Object.defineProperty(contextWithRootsGetter, 'roots', {
      enumerable: true,
      get: throwing,
    });
    for (const entry of receiptEntries(
      asArtifact({ ...artifact(), context: contextWithRootsGetter }),
    )) {
      expect(entry).toThrow(TypeError);
      expect(entry).toThrow(/Axiom: the artifact/);
    }
    expect(invoked).toBe(false);
  });

  it('refuses a proxied context.roots list at the artifact receipt without invoking its get trap', () => {
    let invoked = false;
    const roots = new Proxy([null] as unknown[], {
      get: () => {
        invoked = true;
        throw new Error('the receipt invoked the array get trap');
      },
    });
    const normal = asArtifact({ ...artifact(), context: { roots: [null] } });
    const proxied = asArtifact({ ...artifact(), context: { roots } });
    let normalMessage: string | undefined;
    try {
      evaluate(normal, VALID_INPUT);
    } catch (error) {
      normalMessage = error instanceof Error ? error.message : undefined;
    }
    expect(normalMessage).toMatch(/Axiom: the artifact states context\.roots\[0\]/);
    for (const entry of receiptEntries(proxied)) {
      let message: string | undefined;
      try {
        entry();
      } catch (error) {
        message = error instanceof Error ? error.message : undefined;
      }
      expect(message).toBe(normalMessage);
    }
    expect(invoked).toBe(false);

    const valid = asArtifact({
      ...artifact(),
      context: { roots: [{ path: 'context.region', primitive: 'string' }] },
    });
    expect(() => evaluate(valid, VALID_INPUT)).not.toThrow();
  });

  it('refuses an accessor context or accessor context.roots on a compiled expression without invoking getters', () => {
    let invoked = false;
    const throwing = (): never => {
      invoked = true;
      throw new Error('the receipt invoked an accessor');
    };
    const declarationsWithContextGetter: Record<string, unknown> = {};
    Object.defineProperty(declarationsWithContextGetter, 'context', {
      enumerable: true,
      get: throwing,
    });
    const contextGetterExpression = {
      exprVersion: 1,
      expr: LITERAL,
      declarations: declarationsWithContextGetter,
    };
    expect(() => evaluateExpr(contextGetterExpression as never, { values: {} })).toThrow(TypeError);
    expect(() => evaluateExpr(contextGetterExpression as never, { values: {} })).toThrow(
      /Axiom: the compiled expression/,
    );
    expect(invoked).toBe(false);

    const contextWithRootsGetter: Record<string, unknown> = {};
    Object.defineProperty(contextWithRootsGetter, 'roots', {
      enumerable: true,
      get: throwing,
    });
    const rootsGetterExpression = {
      exprVersion: 1,
      expr: LITERAL,
      declarations: { context: contextWithRootsGetter },
    };
    expect(() => evaluateExpr(rootsGetterExpression as never, { values: {} })).toThrow(TypeError);
    expect(() => evaluateExpr(rootsGetterExpression as never, { values: {} })).toThrow(
      /Axiom: the compiled expression/,
    );
    expect(invoked).toBe(false);
  });

  it('still admits the declarations the compiler emits', () => {
    // The receipt must not grow into a second metaschema: an optional member may be absent, and
    // a legal declaration set is admitted.
    for (const declarations of [
      {},
      {
        fields: [{ fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' }],
        context: { roots: [{ path: 'context.region', primitive: 'string' }] },
        schemaVersion: 3,
      },
    ]) {
      expect(() =>
        evaluateExpr({ exprVersion: 1, declarations, expr: LITERAL } as never, { values: {} }),
      ).not.toThrow();
    }
  });
});
