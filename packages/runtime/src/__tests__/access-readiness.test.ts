import { describe, expect, it } from 'vitest';
import {
  createAccessWindow,
  createEngine,
  describeFormState,
  evaluateSubmission,
  submissionVerdict,
} from '../index.js';
import type {
  AccessEntry,
  AccessOverlay,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  ExprNode,
  FormBlocker,
  FormUndeterminedCheck,
  SubmissionVerdict,
} from '../index.js';

/**
 * Readiness is a function of the schema, the rules and the access overlay, `RULES-2.1.1`.
 *
 * A backend may redact or mask the form it serves, and the client is not the enforcement point.
 * A required value or a check whose reads this device may never perform must not block usability,
 * submission or review sign-off: no respondent action settles it. Only a genuinely absent or null
 * value the client may fill blocks, and only a readable value that fails its rule does.
 *
 * The matrix below is two-dimensional: the value the record holds, crossed with the access answer
 * for the binding the rule reads. Every row states which of the four dispositions it earns, and the
 * disposition is readiness's alone. The sealed report keeps stating what it stated before, so each
 * case also asserts that the rule result is the same `UNKNOWN`, `FAIL`, `PASS` or `DEFERRED` the
 * report always carried, and that no member was added for the disposition.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const string = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const path = (name: string): ExprNode => ({ kind: 'path', path: name });
const compare = (op: '==' | '>' | '!=', left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op,
  args: [left, right],
});
const and = (...args: readonly ExprNode[]): ExprNode => ({ kind: 'and', args });
const or = (...args: readonly ExprNode[]): ExprNode => ({ kind: 'or', args });

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_text', primitive: 'string', control: 'text' },
  { fieldId: 'f_secret', primitive: 'string', control: 'text' },
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
];

const ROW_FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row_key' },
    fields: [
      { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
    ],
  },
];

function schema(fields: readonly CompiledField[], rules: readonly CompiledRule[]): CompiledSchema {
  return { schemaId: 'access_readiness', schemaVersion: 1, exprVersion: 1, fields, rules };
}

/** A field-scope rule of one kind reading one expression against one target. */
function fieldRule(
  ruleId: string,
  kind: 'validate' | 'required' | 'screen',
  fieldId: string,
  expr: ExprNode,
): CompiledRule {
  return {
    ruleId,
    kind,
    scope: 'field',
    fieldId,
    severity: 'block',
    evaluateOn: 'client',
    messageKey: `m.${ruleId}`,
    expr,
  };
}

/** An item-scope rule of one kind reading its row through `$it`. */
function itemRule(
  ruleId: string,
  kind: 'validate' | 'required',
  targetFieldId: string | undefined,
  expr: ExprNode,
): CompiledRule {
  return {
    ruleId,
    kind,
    scope: 'item',
    fieldId: 'f_rows',
    ...(targetFieldId === undefined ? {} : { targetFieldId }),
    severity: 'block',
    evaluateOn: 'client',
    messageKey: `m.${ruleId}`,
    expr,
  };
}

/** An overlay stating one access answer per named declaration and `read_write` for everything else. */
function overlayOf(
  stated: Readonly<Record<string, AccessEntry['access']>>,
  allowMaskedRead?: readonly string[],
): AccessOverlay {
  return {
    accessVersion: 1,
    defaultAccess: 'read_write',
    ...(allowMaskedRead === undefined ? {} : { allowMaskedRead }),
    rules: Object.entries(stated).map(([fieldId, access]) => ({
      kind: 'exact' as const,
      match: fieldId,
      access,
    })),
  };
}

interface Expectation {
  readonly verdict: SubmissionVerdict;
  readonly status: 'PASS' | 'FAIL' | 'UNKNOWN' | 'DEFERRED';
  readonly blocker?: Partial<FormBlocker>;
  readonly check?: Partial<FormUndeterminedCheck>;
  readonly deferred?: true;
}

/** One matrix case, asserted through the derived state and the one verdict door. */
interface Case {
  readonly name: string;
  readonly fields?: readonly CompiledField[];
  readonly rule: CompiledRule;
  readonly values: Readonly<Record<string, unknown>>;
  readonly overlay?: AccessOverlay;
  readonly access?: readonly AccessEntry[];
  readonly sessionWrites?: readonly {
    readonly fieldId: string;
    readonly rowKey?: string | number;
  }[];
  readonly redacted?: readonly { readonly fieldId: string; readonly rowKey?: string | number }[];
  readonly expected: Expectation;
}

/** The record one case states, with the host facts both doors read from the same body. */
function bodyOf(testCase: Case): EvaluationInput {
  const values = testCase.values;
  const host = {
    ...(testCase.sessionWrites === undefined ? {} : { sessionWrites: testCase.sessionWrites }),
    ...(testCase.redacted === undefined ? {} : { redacted: testCase.redacted }),
  };
  // An overlay and a flattened projection are alternatives, never both (`[ACCESS-2.1.1]`).
  if (testCase.overlay !== undefined) return { values, overlay: testCase.overlay, ...host };
  if (testCase.access !== undefined) return { values, access: testCase.access, ...host };
  return { values, ...host };
}

function assertCase(testCase: Case): void {
  const compiled = schema(testCase.fields ?? FIELDS, [testCase.rule]);
  const state = describeFormState(compiled, bodyOf(testCase));
  const { expected } = testCase;
  const result = state.report.rules.find((rule) => rule.ruleId === testCase.rule.ruleId);
  // The sealed report states the outcome it always did, and gains no member for the disposition.
  expect(result?.status, `${testCase.name}: the report keeps its outcome`).toBe(expected.status);
  expect(Object.keys(result ?? {}), `${testCase.name}: no disposition member`).not.toContain(
    'skipped',
  );
  expect(
    JSON.stringify(state.report),
    `${testCase.name}: no disposition reaches the report`,
  ).not.toContain('skipped');
  expect(state.verdict, `${testCase.name}: the verdict`).toBe(expected.verdict);
  if (expected.blocker !== undefined) {
    expect(state.blockers).toContainEqual(expect.objectContaining(expected.blocker));
  } else {
    expect(state.blockers, `${testCase.name}: no blocker`).toEqual([]);
  }
  if (expected.check !== undefined) {
    expect(state.undeterminedChecks).toContainEqual(expect.objectContaining(expected.check));
  } else {
    expect(state.undeterminedChecks, `${testCase.name}: no open question`).toEqual([]);
  }
  expect(state.hasDeferredChecks, `${testCase.name}: the handoff flag`).toBe(
    expected.deferred === true,
  );
  // The admission door answers the same verdict as the derivation.
  const decision = submissionVerdict(
    compiled,
    bodyOf(testCase),
    {},
    {},
    { kind: 'trusted-host', reason: 'the case states a record this test built' },
  );
  expect(decision.outcome, `${testCase.name}: the submission door`).toBe(expected.verdict);
}

const FAILING_OVER_SECRET = compare('==', path('f_secret'), string('open'));
const FAILING_OVER_TEXT = compare('==', path('f_text'), string('open'));

describe('a required value crosses the value state with the access answer', () => {
  const required = (fieldId: string): CompiledRule =>
    fieldRule(`r_${fieldId}_required`, 'required', fieldId, TRUE);

  it.each<Case>([
    {
      name: 'read_write: an absent value is the respondent gap and blocks',
      rule: required('f_text'),
      values: {},
      overlay: overlayOf({}),
      expected: {
        verdict: 'BLOCKED',
        status: 'PASS',
        blocker: { kind: 'required', fieldId: 'f_text' },
      },
    },
    {
      name: 'read_write: an authored null is the respondent gap and blocks',
      rule: required('f_text'),
      values: { f_text: null },
      overlay: overlayOf({}),
      expected: {
        verdict: 'BLOCKED',
        status: 'PASS',
        blocker: { kind: 'required', fieldId: 'f_text' },
      },
    },
    {
      name: 'read_write: a present empty string is a value the respondent entered',
      rule: required('f_text'),
      values: { f_text: '' },
      overlay: overlayOf({}),
      expected: { verdict: 'SUBMIT', status: 'PASS' },
    },
    {
      name: 'read_only: an absent value cannot be filled, so it is the server handoff',
      rule: required('f_text'),
      values: {},
      overlay: overlayOf({ f_text: 'read_only' }),
      expected: { verdict: 'SUBMIT', status: 'PASS', deferred: true },
    },
    {
      name: 'read_only: a present value satisfies the requirement',
      rule: required('f_text'),
      values: { f_text: 'typed' },
      overlay: overlayOf({ f_text: 'read_only' }),
      expected: { verdict: 'SUBMIT', status: 'PASS' },
    },
    {
      name: 'stored write_only: a genuinely empty value is fillable and blocks',
      rule: required('f_text'),
      values: {},
      overlay: overlayOf({ f_text: 'write_only' }),
      expected: {
        verdict: 'BLOCKED',
        status: 'PASS',
        blocker: { kind: 'required', fieldId: 'f_text' },
      },
    },
    {
      name: 'stored write_only: a recorded value satisfies the requirement without being read',
      rule: required('f_text'),
      values: { f_text: 'stored' },
      overlay: overlayOf({ f_text: 'write_only' }),
      expected: { verdict: 'SUBMIT', status: 'PASS' },
    },
    {
      name: 'session-written write_only: the record holds what this session wrote',
      rule: required('f_text'),
      values: { f_text: 'mine' },
      overlay: overlayOf({ f_text: 'write_only' }),
      sessionWrites: [{ fieldId: 'f_text' }],
      expected: { verdict: 'SUBMIT', status: 'PASS' },
    },
    {
      name: 'masked: an absent value is not the respondent to set',
      rule: required('f_text'),
      values: {},
      overlay: overlayOf({ f_text: 'masked' }),
      expected: { verdict: 'SUBMIT', status: 'PASS', deferred: true },
    },
    {
      name: 'masked: presence is metadata, so a present value is satisfied',
      rule: required('f_text'),
      values: { f_text: 'held' },
      overlay: overlayOf({ f_text: 'masked' }),
      expected: { verdict: 'SUBMIT', status: 'PASS' },
    },
    {
      name: 'redacted: the server holds the value, so the requirement is a handoff',
      rule: required('f_text'),
      values: { f_text: 'held' },
      overlay: overlayOf({}),
      redacted: [{ fieldId: 'f_text' }],
      expected: { verdict: 'SUBMIT', status: 'PASS', deferred: true },
    },
  ])('$name', assertCase);

  it('states the handoff at the binding as deferred rather than missing', () => {
    const compiled = schema(FIELDS, [required('f_text')]);
    const state = describeFormState(compiled, {
      values: {},
      overlay: overlayOf({ f_text: 'read_only' }),
    });
    const field = state.fields.find((entry) => entry.fieldId === 'f_text');
    expect(field?.missingRequired).toBe('deferred');
    expect(field?.required).toBe(true);
    // A host still reads the fact: the value is absent, and the tier holding it fills it.
    expect(field?.value).toEqual({ kind: 'absent' });
  });

  it('keeps the fail-closed default answering a requirement, because it states no owner', () => {
    // No access answer at all is the host declining to say, not the host saying the backend owns
    // every value. The record still holds no value, so the gap is the respondent's.
    const compiled = schema(FIELDS, [required('f_text')]);
    const state = describeFormState(compiled, { values: {} });
    expect(state.blockers).toContainEqual({
      kind: 'required',
      fieldId: 'f_text',
      messageKey: 'm.r_f_text_required',
    });
    expect(state.verdict).toBe('BLOCKED');
  });
});

describe('a redacted value defers the requirement it satisfies', () => {
  it('resolves a session write in the public access window', () => {
    const access = createAccessWindow(
      FIELDS,
      {
        values: { f_text: 'mine' },
        overlay: overlayOf({}),
        redacted: [{ fieldId: 'f_text' }],
        sessionWrites: [{ fieldId: 'f_text' }],
      },
      {},
    );
    expect(access.isRedacted({ fieldId: 'f_text' })).toBe(false);
    expect(access.delivery({ fieldId: 'f_text' })).toEqual({
      reason: 'read_write',
      deliverable: true,
    });
  });

  it('lets a permitted session write replace the withheld value', () => {
    const engine = createEngine(
      schema(FIELDS, [fieldRule('r_check', 'validate', 'f_text', FAILING_OVER_TEXT)]),
      {
        input: {
          // The served projection names the held value without delivering it.
          values: {},
          overlay: overlayOf({}),
          redacted: [{ fieldId: 'f_text' }],
        },
        ports: {},
      },
    );
    expect(engine.getFormState().fields[0]?.value).toEqual({
      kind: 'withheld',
      reason: 'redacted',
    });
    const outcome = engine.setValue({ fieldId: 'f_text' }, 'mine', 'user');
    expect(outcome.outcome).toBe('committed');
    // Redaction describes the server's baseline value. Once this session writes a replacement,
    // that new value is the device's own: the control and a rule reading it must both see it.
    const after = engine.getFormState();
    expect({
      value: after.fields[0]?.value,
      ruleStatus: after.report.rules[0]?.status,
    }).toEqual({ value: { kind: 'value', value: 'mine' }, ruleStatus: 'FAIL' });
  });

  it('uses one session-write redaction answer through both submission doors', () => {
    const compiled = schema(FIELDS, [fieldRule('r_text_required', 'required', 'f_text', TRUE)]);
    const body = {
      values: { f_text: 'mine' },
      overlay: overlayOf({}),
      redacted: [{ fieldId: 'f_text' }],
      sessionWrites: [{ fieldId: 'f_text' }],
    };
    const trust = {
      kind: 'trusted-host',
      reason: 'the case states a record this test built',
    } as const;
    const decision = submissionVerdict(compiled, body, {}, {}, trust);
    expect(decision.outcome).toBe('SUBMIT');
    if (decision.outcome !== 'SUBMIT') throw new Error('the written record was not submittable');
    // Admission, evaluation and projection must not rebuild different redaction answers: this
    // session's value is present, so no requirement remains deferred to the server.
    expect(decision.form.hasDeferredChecks).toBe(false);
    expect(decision.form.fields[0]?.value).toEqual({ kind: 'value', value: 'mine' });
    expect(decision.values).toEqual({ f_text: 'mine' });

    const evaluated = evaluateSubmission(
      compiled,
      { values: body.values },
      {},
      {
        overlay: body.overlay,
        redacted: body.redacted,
        sessionWrites: body.sessionWrites,
      },
      trust,
    );
    expect(evaluated.outcome).toBe('evaluated');
    if (evaluated.outcome === 'refused') throw new Error('the written record was refused');
    expect(evaluated.readiness.hasDeferredChecks).toBe(false);
    expect(evaluated.report.rules[0]?.status).toBe('PASS');
  });

  it('reads deferred at the binding and leaves local readiness clean', () => {
    const compiled = schema(FIELDS, [fieldRule('r_text_required', 'required', 'f_text', TRUE)]);
    const state = describeFormState(compiled, {
      values: { f_text: 'server' },
      overlay: overlayOf({}),
      redacted: [{ fieldId: 'f_text' }],
    });
    expect(state.fields.find((entry) => entry.fieldId === 'f_text')?.missingRequired).toBe(
      'deferred',
    );
    expect(state.hasDeferredChecks).toBe(true);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('exports the value the session wrote over the redaction', () => {
    const engine = createEngine(schema(FIELDS, []), {
      input: {
        values: {},
        overlay: overlayOf({}),
        redacted: [{ fieldId: 'f_text' }],
      },
      ports: {},
    });
    expect(engine.exportSubmission()).toEqual({});

    engine.setValue({ fieldId: 'f_text' }, 'mine', 'user');

    // The projection is the record this device would submit: a value it wrote is its own, so it
    // travels, while the value the server withheld does not.
    expect(engine.exportSubmission()).toEqual({ f_text: 'mine' });
  });

  it('unlocks one redacted row without disclosing its sibling', () => {
    const compiled = schema(ROW_FIELDS, []);
    const engine = createEngine(compiled, {
      input: {
        values: {
          f_rows: [
            { f_row_key: 'r1', f_qty: 1 },
            { f_row_key: 'r2', f_qty: 2 },
          ],
        },
        overlay: overlayOf({}),
        redacted: [
          { fieldId: 'f_qty', rowKey: 'r1' },
          { fieldId: 'f_qty', rowKey: 'r2' },
        ],
      },
      ports: {},
    });
    const rowOf = (rowKey: string): unknown => engine.getField('f_qty', rowKey).value;
    expect(rowOf('r1')).toEqual({ kind: 'withheld', reason: 'redacted' });
    expect(rowOf('r2')).toEqual({ kind: 'withheld', reason: 'redacted' });

    const written = engine.setValue({ fieldId: 'f_qty', rowKey: 'r1' }, 5, 'user');
    expect(written.outcome).toBe('committed');

    // The written row is the device's; the other row the server still holds is not unlocked by it.
    expect(rowOf('r1')).toEqual({ kind: 'value', value: 5 });
    expect(rowOf('r2')).toEqual({ kind: 'withheld', reason: 'redacted' });
  });

  it('does not unlock a redacted container through one of its members', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_box',
        primitive: 'record',
        fields: [
          { fieldId: 'f_a', primitive: 'string', control: 'text' },
          { fieldId: 'f_b', primitive: 'string', control: 'text' },
        ],
      },
    ];
    const engine = createEngine(schema(fields, []), {
      input: {
        values: { f_box: { f_a: 'A', f_b: 'B' } },
        overlay: overlayOf({}),
        redacted: [{ fieldId: 'f_box' }],
      },
      ports: {},
    });
    const written = engine.setValue({ fieldId: 'f_a' }, 'mine', 'user');
    expect(written.outcome).toBe('committed');

    // A member write names no entry the host withheld, so the container payload and its siblings
    // stay withheld: unlocking them would disclose the server's other members.
    expect(engine.getField('f_box').value).toEqual({ kind: 'withheld', reason: 'redacted' });
    expect(engine.getField('f_a').value).toEqual({ kind: 'withheld', reason: 'redacted' });
    expect(engine.exportSubmission()).toEqual({});
  });

  it('does not unlock a row of an array the overlay resolves as one redacted payload', () => {
    // A caller stating a session write for one row of a redacted array still leaves the payload
    // redacted: the row reference names the whole list, and the rows beside it are the server's.
    // (A user write cannot reach this at all; the array is disabled for that principal.)
    const engine = createEngine(schema(ROW_FIELDS, []), {
      input: {
        values: {
          f_rows: [
            { f_row_key: 'r1', f_qty: 1 },
            { f_row_key: 'r2', f_qty: 2 },
          ],
        },
        overlay: overlayOf({}),
        redacted: [{ fieldId: 'f_rows', rowKey: 'r1' }],
        sessionWrites: [{ fieldId: 'f_rows', rowKey: 'r1' }],
      },
      ports: {},
    });

    expect(engine.getField('f_rows').value).toEqual({ kind: 'withheld', reason: 'redacted' });
    expect(engine.getField('f_qty').value).toEqual({ kind: 'withheld', reason: 'redacted' });
  });

  it('does not unlock a redacted binding through a write to another field', () => {
    const compiled = schema(FIELDS, []);
    const engine = createEngine(compiled, {
      input: {
        values: { f_count: 1 },
        overlay: overlayOf({}),
        redacted: [{ fieldId: 'f_text' }],
      },
      ports: {},
    });
    const written = engine.setValue({ fieldId: 'f_count' }, 2, 'user');
    expect(written.outcome).toBe('committed');
    expect(engine.getField('f_text').value).toEqual({ kind: 'withheld', reason: 'redacted' });
  });
});

describe('a conditional requirement reads the same access answer as its condition', () => {
  const conditional = (condition: ExprNode): CompiledRule =>
    fieldRule('r_text_required', 'required', 'f_text', condition);

  it.each<Case>([
    {
      name: 'the condition holds and the target is absent: blocks',
      rule: conditional(TRUE),
      values: {},
      overlay: overlayOf({}),
      expected: {
        verdict: 'BLOCKED',
        status: 'PASS',
        blocker: { kind: 'required', fieldId: 'f_text' },
      },
    },
    {
      name: 'the condition holds and the target is read_only: the server handoff',
      rule: conditional(TRUE),
      values: {},
      overlay: overlayOf({ f_text: 'read_only' }),
      expected: { verdict: 'SUBMIT', status: 'PASS', deferred: true },
    },
    {
      name: 'the condition reads a masked field: the requirement is skipped',
      rule: conditional(path('f_flag')),
      values: { f_flag: true },
      overlay: overlayOf({ f_flag: 'masked' }),
      expected: { verdict: 'SUBMIT', status: 'UNKNOWN' },
    },
    {
      name: 'the condition reads a masked field and an unfilled readable one: undetermined',
      rule: conditional(and(path('f_flag'), compare('>', path('f_count'), string('0')))),
      values: { f_flag: true },
      overlay: overlayOf({ f_flag: 'masked' }),
      expected: {
        verdict: 'UNDETERMINED',
        status: 'UNKNOWN',
        check: { kind: 'required', fieldId: 'f_text' },
      },
    },
    {
      name: 'the condition reads only an unfilled readable field: undetermined',
      rule: conditional(path('f_flag')),
      values: {},
      overlay: overlayOf({}),
      expected: {
        verdict: 'UNDETERMINED',
        status: 'UNKNOWN',
        check: { kind: 'required', fieldId: 'f_text' },
      },
    },
  ])('$name', assertCase);

  it('names an access-skipped required condition in skippedChecks', () => {
    const state = describeFormState(schema(FIELDS, [conditional(path('f_flag'))]), {
      values: { f_flag: true },
      overlay: overlayOf({ f_flag: 'masked' }),
    });
    // The condition's UNKNOWN is access-caused, so the report keeps that outcome while the
    // readiness projection names the check a host must leave out of its painted results.
    expect(state.report.rules[0]?.status).toBe('UNKNOWN');
    expect(state.skippedChecks).toEqual([
      { kind: 'rule', ruleId: 'r_text_required', fieldId: 'f_text' },
    ]);
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });
});

describe('a validate rule decides from the readable side it can see', () => {
  it.each<Case>([
    {
      name: 'a readable value that fails its rule blocks',
      rule: fieldRule('r_check', 'validate', 'f_text', FAILING_OVER_TEXT),
      values: { f_text: 'closed' },
      overlay: overlayOf({}),
      expected: {
        verdict: 'BLOCKED',
        status: 'FAIL',
        blocker: { kind: 'rule', ruleId: 'r_check' },
      },
    },
    {
      name: 'a readable value that passes its rule submits',
      rule: fieldRule('r_check', 'validate', 'f_text', FAILING_OVER_TEXT),
      values: { f_text: 'open' },
      overlay: overlayOf({}),
      expected: { verdict: 'SUBMIT', status: 'PASS' },
    },
    {
      name: 'a masked read leaves the check skipped, and the report says UNKNOWN',
      rule: fieldRule('r_check', 'validate', 'f_text', FAILING_OVER_SECRET),
      values: { f_secret: 'open' },
      overlay: overlayOf({ f_secret: 'masked' }),
      expected: { verdict: 'SUBMIT', status: 'UNKNOWN' },
    },
    {
      name: 'a stored write_only read leaves the check skipped',
      rule: fieldRule('r_check', 'validate', 'f_text', FAILING_OVER_SECRET),
      values: { f_secret: 'open' },
      overlay: overlayOf({ f_secret: 'write_only' }),
      expected: { verdict: 'SUBMIT', status: 'UNKNOWN' },
    },
    {
      name: 'a session-written write_only value is readable, so the rule decides',
      rule: fieldRule('r_check', 'validate', 'f_text', FAILING_OVER_SECRET),
      values: { f_secret: 'closed' },
      overlay: overlayOf({ f_secret: 'write_only' }),
      sessionWrites: [{ fieldId: 'f_secret' }],
      expected: {
        verdict: 'BLOCKED',
        status: 'FAIL',
        blocker: { kind: 'rule', ruleId: 'r_check' },
      },
    },
    {
      name: 'allowMaskedRead lifts the mask for the rule, so its verdict stands',
      rule: fieldRule('r_check', 'validate', 'f_text', FAILING_OVER_SECRET),
      values: { f_secret: 'closed' },
      overlay: overlayOf({ f_secret: 'masked' }, ['f_secret']),
      expected: {
        verdict: 'BLOCKED',
        status: 'FAIL',
        blocker: { kind: 'rule', ruleId: 'r_check' },
      },
    },
    {
      name: 'a read_only value is readable, so its failure blocks',
      rule: fieldRule(
        'r_check',
        'validate',
        'f_text',
        compare('==', path('f_secret'), string('x')),
      ),
      values: { f_secret: 'y' },
      overlay: overlayOf({ f_secret: 'read_only' }),
      expected: {
        verdict: 'BLOCKED',
        status: 'FAIL',
        blocker: { kind: 'rule', ruleId: 'r_check' },
      },
    },
    {
      name: 'a redacted value leaves the rule a server handoff',
      rule: fieldRule('r_check', 'validate', 'f_text', FAILING_OVER_SECRET),
      values: { f_secret: 'open' },
      overlay: overlayOf({}),
      redacted: [{ fieldId: 'f_secret' }],
      expected: { verdict: 'SUBMIT', status: 'DEFERRED', deferred: true },
    },
    {
      name: 'an unfilled readable input leaves the check open',
      rule: fieldRule('r_check', 'validate', 'f_text', FAILING_OVER_SECRET),
      values: {},
      overlay: overlayOf({}),
      expected: {
        verdict: 'UNDETERMINED',
        status: 'UNKNOWN',
        check: { kind: 'rule', ruleId: 'r_check' },
      },
    },
    {
      name: 'an unreadable input beside an unfilled readable one leaves the check open',
      rule: fieldRule('r_check', 'validate', 'f_text', and(FAILING_OVER_SECRET, FAILING_OVER_TEXT)),
      values: { f_secret: 'open' },
      overlay: overlayOf({ f_secret: 'masked' }),
      expected: {
        verdict: 'UNDETERMINED',
        status: 'UNKNOWN',
        check: { kind: 'rule', ruleId: 'r_check' },
      },
    },
    {
      name: 'an unreadable input beside a decided readable failing side still blocks',
      rule: fieldRule('r_check', 'validate', 'f_text', and(FAILING_OVER_TEXT, FAILING_OVER_SECRET)),
      values: { f_secret: 'open', f_text: 'closed' },
      overlay: overlayOf({ f_secret: 'masked' }),
      expected: {
        verdict: 'BLOCKED',
        status: 'FAIL',
        blocker: { kind: 'rule', ruleId: 'r_check' },
      },
    },
    {
      name: 'an unreadable input beside a decided readable passing side is a pass',
      rule: fieldRule(
        'r_check',
        'validate',
        'f_text',
        or(compare('==', path('f_text'), string('open')), FAILING_OVER_SECRET),
      ),
      values: { f_secret: 'open', f_text: 'open' },
      overlay: overlayOf({ f_secret: 'masked' }),
      expected: { verdict: 'SUBMIT', status: 'PASS' },
    },
    {
      name: 'a branch that never reads the withheld field decides on the readable one',
      rule: fieldRule('r_check', 'validate', 'f_text', {
        kind: 'if',
        args: [TRUE, FAILING_OVER_TEXT, FAILING_OVER_SECRET],
      }),
      values: { f_secret: 'open', f_text: 'closed' },
      overlay: overlayOf({ f_secret: 'masked' }),
      // The branch not taken is never read, so no refusal belongs to this rule and the check is
      // decided by the readable expression.
      expected: {
        verdict: 'BLOCKED',
        status: 'FAIL',
        blocker: { kind: 'rule', ruleId: 'r_check' },
      },
    },
  ])('$name', assertCase);

  it('names an access-skipped check in skippedChecks, not among the open questions', () => {
    const compiled = schema(FIELDS, [
      fieldRule('r_check', 'validate', 'f_text', FAILING_OVER_SECRET),
    ]);
    const state = describeFormState(compiled, {
      values: { f_secret: 'open' },
      overlay: overlayOf({ f_secret: 'masked' }),
    });
    // The report keeps stating `UNKNOWN` (`RULES-2.1.1`), and readiness names the disposition
    // once so a host painting the result list can leave the check out of both columns.
    expect(state.report.rules.find((rule) => rule.ruleId === 'r_check')?.status).toBe('UNKNOWN');
    expect(state.skippedChecks).toEqual([{ kind: 'rule', ruleId: 'r_check', fieldId: 'f_text' }]);
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('keeps a repeated refused read skipped rather than turning its cache hit into a gap', () => {
    const compiled = schema(FIELDS, [
      fieldRule('r_check', 'validate', 'f_text', and(FAILING_OVER_SECRET, FAILING_OVER_SECRET)),
    ]);
    const state = describeFormState(compiled, {
      values: { f_secret: 'open' },
      overlay: overlayOf({ f_secret: 'masked' }),
    });
    expect(state.report.rules.find((rule) => rule.ruleId === 'r_check')?.status).toBe('UNKNOWN');
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('keeps a readable null input open beside an access refusal', () => {
    const compiled = schema(FIELDS, [
      fieldRule(
        'r_check',
        'validate',
        'f_text',
        and(
          FAILING_OVER_SECRET,
          compare('>', path('f_count'), {
            kind: 'literal',
            domain: 'integer',
            value: 0,
          }),
        ),
      ),
    ]);
    const state = describeFormState(compiled, {
      values: { f_secret: 'open', f_count: null },
      overlay: overlayOf({ f_secret: 'masked' }),
    });
    // Null is a gap the respondent may fill, just as an absent readable input is. The masked
    // read must not hide that open question and let the undecided record submit.
    expect(state.report.rules.find((rule) => rule.ruleId === 'r_check')?.status).toBe('UNKNOWN');
    expect(state.undeterminedChecks).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_check',
        fieldId: 'f_text',
        messageKey: 'm.r_check',
      },
    ]);
    expect(state.verdict).toBe('UNDETERMINED');
  });

  it('keeps the server handoff when a refusal and a redaction both leave a rule undecided', () => {
    const compiled = schema(FIELDS, [
      fieldRule('r_check', 'validate', 'f_text', and(FAILING_OVER_SECRET, path('f_flag'))),
    ]);
    const state = describeFormState(compiled, {
      values: { f_secret: 'open', f_flag: true },
      overlay: overlayOf({ f_secret: 'masked' }),
      redacted: [{ fieldId: 'f_flag' }],
    });
    expect(state.report.rules.find((rule) => rule.ruleId === 'r_check')?.status).toBe('UNKNOWN');
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
    expect(state.hasDeferredChecks).toBe(true);
  });

  it('keeps the handoff for a required condition and for a screen, not only a validate', () => {
    // The handoff is a fact about the rule's reads, so every kind that can read a redacted input
    // states it: a requirement the server has to settle and a screen it has to decide alike.
    const required = describeFormState(
      schema(FIELDS, [
        fieldRule(
          'r_text_required',
          'required',
          'f_text',
          and(FAILING_OVER_SECRET, path('f_flag')),
        ),
      ]),
      {
        values: { f_secret: 'open', f_flag: true },
        overlay: overlayOf({ f_secret: 'masked' }),
        redacted: [{ fieldId: 'f_flag' }],
      },
    );
    expect(required.hasDeferredChecks).toBe(true);
    expect(required.verdict).toBe('SUBMIT');

    const screen = describeFormState(
      schema(FIELDS, [
        fieldRule('r_screen', 'screen', 'f_text', and(FAILING_OVER_SECRET, path('f_flag'))),
      ]),
      {
        values: { f_secret: 'open', f_flag: true },
        overlay: overlayOf({ f_secret: 'masked' }),
        redacted: [{ fieldId: 'f_flag' }],
      },
    );
    expect(screen.hasDeferredChecks).toBe(true);
    expect(screen.undeterminedChecks).toEqual([]);
    expect(screen.verdict).toBe('SUBMIT');
  });

  it('never quotes the refused value in the blocker or the report', () => {
    const compiled = schema(FIELDS, [
      fieldRule('r_check', 'validate', 'f_text', compare('==', path('f_secret'), string('open'))),
    ]);
    const state = describeFormState(compiled, {
      values: { f_secret: 'MARKER-classified' },
      overlay: overlayOf({ f_secret: 'masked' }),
    });
    expect(JSON.stringify(state)).not.toContain('MARKER-classified');
  });
});

describe('an item rule answers per row and per access answer', () => {
  const ROWS = {
    f_rows: [
      { f_row_key: 'r1', f_qty: 3, f_note: 'typed' },
      { f_row_key: 'r2', f_qty: 0, f_note: 'typed' },
    ],
  };
  const EVERY_ROW_WRITABLE: readonly AccessEntry[] = [
    { fieldId: 'f_rows', access: 'read_write' },
    { fieldId: 'f_row_key', access: 'read_write' },
    { fieldId: 'f_qty', access: 'read_write' },
    { fieldId: 'f_note', access: 'read_write' },
  ];
  const GREATER_THAN_ZERO = compare('>', path('$it.f_qty'), {
    kind: 'literal',
    domain: 'integer',
    value: 0,
  });

  it('reports the failing readable row and blocks', () => {
    const compiled = schema(ROW_FIELDS, [
      itemRule('r_row_check', 'validate', 'f_qty', GREATER_THAN_ZERO),
    ]);
    const state = describeFormState(compiled, { values: ROWS, access: EVERY_ROW_WRITABLE });
    expect(state.report.rules.map((rule) => [rule.rowKey, rule.status])).toEqual([
      ['r1', 'PASS'],
      ['r2', 'FAIL'],
    ]);
    expect(state.blockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_row_check',
        fieldId: 'f_qty',
        rowKey: 'r2',
        messageKey: 'm.r_row_check',
      },
    ]);
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('skips only the row whose member read was refused', () => {
    const compiled = schema(ROW_FIELDS, [
      itemRule('r_row_check', 'validate', 'f_qty', GREATER_THAN_ZERO),
    ]);
    const state = describeFormState(compiled, {
      values: ROWS,
      access: [...EVERY_ROW_WRITABLE, { fieldId: 'f_qty', rowKey: 'r1', access: 'masked' }],
    });
    expect(state.report.rules.map((rule) => [rule.rowKey, rule.status])).toEqual([
      ['r1', 'UNKNOWN'],
      ['r2', 'FAIL'],
    ]);
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.blockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_row_check',
        fieldId: 'f_qty',
        rowKey: 'r2',
        messageKey: 'm.r_row_check',
      },
    ]);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('keeps the member on screen and withholds only the restricted row', () => {
    const compiled = schema(ROW_FIELDS, [
      itemRule('r_row_check', 'validate', 'f_qty', GREATER_THAN_ZERO),
    ]);
    const state = describeFormState(compiled, {
      values: ROWS,
      access: [...EVERY_ROW_WRITABLE, { fieldId: 'f_qty', rowKey: 'r1', access: 'masked' }],
    });
    const qty = state.fields.find((field) => field.fieldId === 'f_qty');
    // One row's restriction is that row's answer: the column is on screen, the cell it withholds
    // states why, and the sibling row keeps its own value (`[ACCESS-1.3.1]`).
    expect(qty?.access).toBe('read_write');
    expect(qty?.visible).toBe(true);
    expect(qty?.rows?.map((row) => [row.rowKey, row.value])).toEqual([
      ['r1', { kind: 'withheld', reason: 'masked' }],
      ['r2', { kind: 'value', value: 0 }],
    ]);
    // The array is one payload, so its own value stays withheld: no cell of it is stated there.
    expect(state.fields.find((field) => field.fieldId === 'f_rows')?.value).toEqual({
      kind: 'withheld',
      reason: 'hidden',
    });
  });

  it('does not attribute one row’s refused member to a readable sibling row', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_key' },
        fields: [
          { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
        ],
      },
    ];
    const compiled = schema(fields, [
      itemRule('r_row_check', 'validate', 'f_flag', path('$it.f_flag')),
      // The second rule reads the same array from the reader's cache; replay must retain the row.
      itemRule('r_row_check_cached', 'validate', 'f_flag', path('$it.f_flag')),
    ]);
    const state = describeFormState(compiled, {
      values: {
        f_rows: [
          { f_row_key: 'r1', f_flag: true },
          { f_row_key: 'r2', f_flag: null },
        ],
      },
      access: [
        { fieldId: 'f_rows', access: 'read_write' },
        { fieldId: 'f_row_key', access: 'read_write' },
        { fieldId: 'f_flag', access: 'read_write' },
        { fieldId: 'f_flag', rowKey: 'r1', access: 'masked' },
      ],
    });
    expect(state.report.rules.map((rule) => [rule.rowKey, rule.status])).toEqual([
      ['r1', 'UNKNOWN'],
      ['r2', 'UNKNOWN'],
      ['r1', 'UNKNOWN'],
      ['r2', 'UNKNOWN'],
    ]);
    expect(state.undeterminedChecks).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_row_check',
        fieldId: 'f_flag',
        rowKey: 'r2',
        messageKey: 'm.r_row_check',
      },
      {
        kind: 'rule',
        ruleId: 'r_row_check_cached',
        fieldId: 'f_flag',
        rowKey: 'r2',
        messageKey: 'm.r_row_check_cached',
      },
    ]);
    expect(state.verdict).toBe('UNDETERMINED');
  });

  it('skips only the row whose container access was refused', () => {
    const compiled = schema(ROW_FIELDS, [
      itemRule('r_row_check', 'validate', 'f_qty', GREATER_THAN_ZERO),
    ]);
    const state = describeFormState(compiled, {
      values: ROWS,
      access: [...EVERY_ROW_WRITABLE, { fieldId: 'f_rows', rowKey: 'r1', access: 'masked' }],
    });
    // The first row's unreadable container is skipped, but the readable sibling still answers
    // and its decided failure still blocks. A row-exact restriction is not a row-less verdict.
    expect(state.report.rules.map((rule) => [rule.rowKey, rule.status])).toEqual([
      ['r1', 'UNKNOWN'],
      ['r2', 'FAIL'],
    ]);
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.blockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_row_check',
        fieldId: 'f_qty',
        rowKey: 'r2',
        messageKey: 'm.r_row_check',
      },
    ]);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('keeps an item requirement on the row the access answer says is fillable', () => {
    const compiled = schema(ROW_FIELDS, [itemRule('r_row_required', 'required', 'f_qty', TRUE)]);
    const state = describeFormState(compiled, {
      values: { f_rows: [{ f_row_key: 'r1' }, { f_row_key: 'r2' }] },
      access: [...EVERY_ROW_WRITABLE, { fieldId: 'f_qty', rowKey: 'r1', access: 'read_only' }],
    });
    const qty = state.fields.find((field) => field.fieldId === 'f_qty');
    // One row's member cannot be filled and the other's can, so only the second blocks.
    expect(qty?.rows?.map((row) => [row.rowKey, row.missingRequired])).toEqual([
      ['r1', 'deferred'],
      ['r2', 'missing'],
    ]);
    expect(state.blockers).toEqual([
      {
        kind: 'required',
        fieldId: 'f_qty',
        rowKey: 'r2',
        rowName: 'r2',
        messageKey: 'm.r_row_required',
      },
    ]);
  });

  it('attributes a withheld neighbour to the row that read it', () => {
    const compiled = schema(ROW_FIELDS, [
      itemRule('r_row_check', 'validate', 'f_qty', {
        kind: 'if',
        args: [
          compare('==', path('$it.f_row_key'), string('r1')),
          TRUE,
          compare('>', path('$prev.f_qty'), { kind: 'literal', domain: 'integer', value: 0 }),
        ],
      }),
    ]);
    const state = describeFormState(compiled, {
      values: ROWS,
      access: [...EVERY_ROW_WRITABLE, { fieldId: 'f_qty', rowKey: 'r1', access: 'masked' }],
    });
    // The second row reads the first row through `$prev`. Its refusal belongs to the rule
    // instance that consumed it, not to the first row's own decided answer.
    expect(state.report.rules.map((entry) => [entry.rowKey, entry.status])).toEqual([
      ['r1', 'PASS'],
      ['r2', 'UNKNOWN'],
    ]);
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('lets a row redaction outrank an unproduced member', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_key' },
        fields: [
          { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_half', primitive: 'integer', control: 'integer' },
        ],
      },
    ];
    const compiled = schema(fields, [
      {
        ruleId: 'r_half',
        kind: 'compute',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_half',
        evaluateOn: 'client',
        messageKey: 'm.r_half',
        expr: path('$it.f_qty'),
      },
      itemRule('r_row_check', 'validate', 'f_half', compare('>', path('$it.f_half'), integer(0))),
    ]);
    const state = describeFormState(compiled, {
      values: { f_rows: [{ f_row_key: 'r1' }, { f_row_key: 'r2', f_qty: 3 }] },
      access: [
        { fieldId: 'f_rows', access: 'read_write' },
        { fieldId: 'f_row_key', access: 'read_write' },
        { fieldId: 'f_qty', access: 'read_write' },
        { fieldId: 'f_half', access: 'read_write' },
      ],
      redacted: [{ fieldId: 'f_half', rowKey: 'r1' }],
    });
    // The writer produced nothing, but the host also holds this row's member. Redaction is the
    // server's `DEFERRED` handoff, not a readable `UNKNOWN` the respondent must settle.
    expect(
      state.report.rules
        .filter((rule) => rule.ruleId === 'r_row_check')
        .map((rule) => [rule.rowKey, rule.status]),
    ).toEqual([
      ['r1', 'DEFERRED'],
      ['r2', 'PASS'],
    ]);
    expect(state.hasDeferredChecks).toBe(true);
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('decides one row from a writer and leaves the undecided row an open question', () => {
    // One writer produces a value for the first row and nothing for the second, so the validate
    // reading it is `PASS` where the writer decided and `UNKNOWN` where it did not. The per-row
    // causes are what readiness reads: an unfilled input is an open question, not a skipped read.
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_key' },
        fields: [
          { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_half', primitive: 'integer', control: 'integer' },
        ],
      },
    ];
    const compiled = schema(fields, [
      {
        ruleId: 'r_half',
        kind: 'compute',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_half',
        evaluateOn: 'client',
        messageKey: 'm.r_half',
        expr: path('$it.f_qty'),
      },
      itemRule(
        'r_row_check',
        'validate',
        'f_half',
        compare('>', path('$it.f_half'), { kind: 'literal', domain: 'integer', value: 0 }),
      ),
    ]);
    const state = describeFormState(compiled, {
      values: { f_rows: [{ f_row_key: 'r1', f_qty: 3 }, { f_row_key: 'r2' }] },
      access: [
        { fieldId: 'f_rows', access: 'read_write' },
        { fieldId: 'f_row_key', access: 'read_write' },
        { fieldId: 'f_qty', access: 'read_write' },
        { fieldId: 'f_half', access: 'read_write' },
      ],
    });
    expect(
      state.report.rules
        .filter((rule) => rule.ruleId === 'r_row_check')
        .map((rule) => [rule.rowKey, rule.status]),
    ).toEqual([
      ['r1', 'PASS'],
      ['r2', 'UNKNOWN'],
    ]);
    expect(state.undeterminedChecks).toContainEqual(
      expect.objectContaining({ kind: 'rule', ruleId: 'r_row_check', rowKey: 'r2' }),
    );
    expect(state.verdict).toBe('UNDETERMINED');
  });
});

describe('a sibling or a container does not inherit another binding refusal', () => {
  const EVERY_ROW_WRITABLE: readonly AccessEntry[] = [
    { fieldId: 'f_rows', access: 'read_write' },
    { fieldId: 'f_row_key', access: 'read_write' },
    { fieldId: 'f_qty', access: 'read_write' },
    { fieldId: 'f_note', access: 'read_write' },
  ];

  it('takes the whole row set off screen when a row of the container is hidden', () => {
    const compiled = schema(ROW_FIELDS, [
      itemRule('r_row_check', 'validate', 'f_note', compare('==', path('$it.f_note'), string('x'))),
    ]);
    const state = describeFormState(compiled, {
      values: {
        f_rows: [
          { f_row_key: 'r1', f_note: 'x' },
          { f_row_key: 'r2', f_note: 'y' },
        ],
      },
      access: [...EVERY_ROW_WRITABLE, { fieldId: 'f_rows', rowKey: 'r1', access: 'hidden' }],
    });
    const note = state.fields.find((field) => field.fieldId === 'f_note');
    // A hidden row is a row no control shows, so the container is one undelivered payload and no
    // cell of it is stated. The rule reads nothing, its `UNKNOWN` is a refused read, and readiness
    // skips it rather than asking the respondent. A merely *masked* row keeps the container on
    // screen and answers each row on its own (`[ACCESS-1.3.1]`), which the per-row case pins.
    expect(note?.rows?.map((row) => [row.rowKey, row.value])).toEqual([
      ['r1', { kind: 'withheld', reason: 'hidden' }],
      ['r2', { kind: 'withheld', reason: 'hidden' }],
    ]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('does not make an array with a withheld natural key an open question', () => {
    const compiled = schema(ROW_FIELDS, [itemRule('r_row_required', 'required', 'f_qty', TRUE)]);
    const overlay: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [
        { kind: 'template', match: 'f_rows@*', access: 'read_write' },
        { kind: 'exact', match: 'f_row_key', access: 'masked' },
      ],
    };
    const state = describeFormState(compiled, {
      values: { f_rows: [{ f_row_key: 'r1', f_qty: 1 }] },
      overlay,
    });
    const rows = state.fields.find((field) => field.fieldId === 'f_rows');
    expect(rows?.rowAddressing).toBe('unsupported');
    // No row can be named for a reason that is not the respondent's, so nothing is asked of them.
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it.each([
    { label: 'masked key', overlay: overlayOf({ f_row_key: 'masked' }) },
    { label: 'write_only key', overlay: overlayOf({ f_row_key: 'write_only' }) },
    { label: 'hidden key', overlay: overlayOf({ f_row_key: 'hidden' }) },
    {
      label: 'redacted key',
      overlay: overlayOf({}),
      redacted: [{ fieldId: 'f_row_key', rowKey: 'SECRET-KEY-441' }],
    },
  ] as const)(
    'blocks missing or null required cells in an unquotable natural-key array without disclosing the key: $label',
    ({ overlay, ...rest }) => {
      const secretKey = 'SECRET-KEY-441';
      const compiled = schema(ROW_FIELDS, [itemRule('r_row_required', 'required', 'f_qty', TRUE)]);
      for (const row of [{ f_row_key: secretKey }, { f_row_key: secretKey, f_qty: null }]) {
        const state = describeFormState(compiled, {
          values: { f_rows: [row] },
          overlay,
          ...('redacted' in rest ? { redacted: rest.redacted } : {}),
        });
        expect(state.verdict).toBe('BLOCKED');
        expect(state.blockers).toEqual([
          {
            kind: 'required',
            fieldId: 'f_qty',
            messageKey: 'm.r_row_required',
          },
        ]);
        expect(state.undeterminedChecks).toEqual([]);
        expect(JSON.stringify(state)).not.toContain(secretKey);
      }
    },
  );

  it('folds deferred, undetermined, and hidden rows for an unquotable natural-key required rule without disclosing keys', () => {
    const secretKey = 'SECRET-KEY-882';
    const compiled = schema(ROW_FIELDS, [itemRule('r_row_required', 'required', 'f_qty', TRUE)]);

    // A non-fillable read_only missing cell is a server handoff, not a blocker.
    const deferred = describeFormState(compiled, {
      values: { f_rows: [{ f_row_key: secretKey }] },
      overlay: overlayOf({ f_row_key: 'write_only', f_qty: 'read_only' }),
    });
    expect(deferred.verdict).toBe('SUBMIT');
    expect(deferred.hasDeferredChecks).toBe(true);
    expect(deferred.blockers).toEqual([]);
    expect(deferred.undeterminedChecks).toEqual([]);
    expect(JSON.stringify(deferred)).not.toContain(secretKey);

    // An undecided computed target leaves the required presence undetermined without disclosing the key.
    const computedSchema = schema(ROW_FIELDS, [
      {
        ruleId: 'r_compute_note',
        kind: 'compute',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_note',
        evaluateOn: 'client',
        expr: path('$it.f_qty'),
      },
      itemRule('r_row_required', 'required', 'f_note', TRUE),
    ]);
    const undecided = describeFormState(computedSchema, {
      values: { f_rows: [{ f_row_key: secretKey }] },
      overlay: overlayOf({ f_row_key: 'write_only' }),
    });
    expect(undecided.verdict).toBe('UNDETERMINED');
    expect(undecided.blockers).toEqual([]);
    expect(undecided.undeterminedChecks).toEqual([
      { kind: 'required', fieldId: 'f_note', messageKey: 'm.r_row_required' },
    ]);
    expect(JSON.stringify(undecided)).not.toContain(secretKey);

    // A hidden row is excluded from the requirement fold.
    const hiddenRow = describeFormState(compiled, {
      values: { f_rows: [{ f_row_key: secretKey }] },
      access: [
        { fieldId: 'f_rows', access: 'read_write' },
        { fieldId: 'f_row_key', access: 'write_only' },
        { fieldId: 'f_qty', access: 'read_write' },
        { fieldId: 'f_qty', rowKey: secretKey, access: 'hidden' },
      ],
    });
    expect(hiddenRow.verdict).toBe('SUBMIT');
    expect(hiddenRow.blockers).toEqual([]);
    expect(hiddenRow.undeterminedChecks).toEqual([]);
    expect(JSON.stringify(hiddenRow)).not.toContain(secretKey);
  });

  it.each([
    {
      label: 'server-owned DEFERRED computed cell',
      rules: [
        {
          ruleId: 'r_compute_note',
          kind: 'compute' as const,
          scope: 'item' as const,
          fieldId: 'f_rows',
          targetFieldId: 'f_note',
          evaluateOn: 'server' as const,
          expr: string('computed'),
        },
        itemRule('r_row_required', 'required', 'f_note', TRUE),
      ],
      row: { f_row_key: 'SECRET-PARITY-991', f_qty: 1 },
      targetFieldId: 'f_note',
      expectedVerdict: 'UNDETERMINED' as const,
      expectedDeferred: true,
      expectedBlockerCount: 0,
      expectedUndeterminedCount: 1,
    },
    {
      label: 'UNKNOWN client computed cell',
      rules: [
        {
          ruleId: 'r_compute_note',
          kind: 'compute' as const,
          scope: 'item' as const,
          fieldId: 'f_rows',
          targetFieldId: 'f_note',
          evaluateOn: 'client' as const,
          expr: path('$it.f_qty'),
        },
        itemRule('r_row_required', 'required', 'f_note', TRUE),
      ],
      row: { f_row_key: 'SECRET-PARITY-991' },
      targetFieldId: 'f_note',
      expectedVerdict: 'UNDETERMINED' as const,
      expectedDeferred: false,
      expectedBlockerCount: 0,
      expectedUndeterminedCount: 1,
    },
    {
      label: 'row-redacted required cell',
      rules: [itemRule('r_row_required', 'required', 'f_qty', TRUE)],
      row: { f_row_key: 'SECRET-PARITY-991' },
      redacted: [{ fieldId: 'f_qty', rowKey: 'SECRET-PARITY-991' }],
      targetFieldId: 'f_qty',
      expectedVerdict: 'SUBMIT' as const,
      expectedDeferred: true,
      expectedBlockerCount: 0,
      expectedUndeterminedCount: 0,
    },
    {
      label: 'missing required cell',
      rules: [itemRule('r_row_required', 'required', 'f_qty', TRUE)],
      row: { f_row_key: 'SECRET-PARITY-991' },
      targetFieldId: 'f_qty',
      expectedVerdict: 'BLOCKED' as const,
      expectedDeferred: false,
      expectedBlockerCount: 1,
      expectedUndeterminedCount: 0,
    },
    {
      label: 'present required cell',
      rules: [itemRule('r_row_required', 'required', 'f_qty', TRUE)],
      row: { f_row_key: 'SECRET-PARITY-991', f_qty: 3 },
      targetFieldId: 'f_qty',
      expectedVerdict: 'SUBMIT' as const,
      expectedDeferred: false,
      expectedBlockerCount: 0,
      expectedUndeterminedCount: 0,
    },
    {
      label: 'unreadable write_only populated cell (presence metadata)',
      rules: [itemRule('r_row_required', 'required', 'f_qty', TRUE)],
      row: { f_row_key: 'SECRET-PARITY-991', f_qty: 3 },
      memberAccess: 'write_only' as const,
      targetFieldId: 'f_qty',
      expectedVerdict: 'SUBMIT' as const,
      expectedDeferred: false,
      expectedBlockerCount: 0,
      expectedUndeterminedCount: 0,
    },
  ])(
    'matches addressed and unaddressed readiness for $label without disclosing unquotable keys',
    ({
      rules,
      row,
      redacted,
      memberAccess,
      targetFieldId,
      expectedVerdict,
      expectedDeferred,
      expectedBlockerCount,
      expectedUndeterminedCount,
    }) => {
      const secretKey = row.f_row_key;
      const compiled = schema(ROW_FIELDS, rules);
      const addressedOverlay = overlayOf(
        memberAccess === undefined ? {} : { [targetFieldId]: memberAccess },
      );
      const unaddressedOverlay = overlayOf({
        f_row_key: 'masked',
        ...(memberAccess === undefined ? {} : { [targetFieldId]: memberAccess }),
      });

      const addressed = describeFormState(compiled, {
        values: { f_rows: [row] },
        overlay: addressedOverlay,
        ...(redacted === undefined ? {} : { redacted }),
      });
      const unaddressed = describeFormState(compiled, {
        values: { f_rows: [row] },
        overlay: unaddressedOverlay,
        ...(redacted === undefined ? {} : { redacted }),
      });

      expect(addressed.verdict).toBe(expectedVerdict);
      expect(addressed.hasDeferredChecks).toBe(expectedDeferred);
      expect(addressed.blockers).toHaveLength(expectedBlockerCount);
      expect(addressed.undeterminedChecks).toHaveLength(expectedUndeterminedCount);

      expect(unaddressed.verdict).toBe(addressed.verdict);
      expect(unaddressed.hasDeferredChecks).toBe(addressed.hasDeferredChecks);
      expect(unaddressed.blockers).toHaveLength(addressed.blockers.length);
      expect(unaddressed.undeterminedChecks).toHaveLength(addressed.undeterminedChecks.length);
      expect(JSON.stringify(unaddressed)).not.toContain(secretKey);
    },
  );

  it('blocks on a later row failure when no natural key may be stated', () => {
    const compiled = schema(ROW_FIELDS, [
      itemRule('r_row_check', 'validate', 'f_qty', compare('>', path('$it.f_qty'), integer(0))),
    ]);
    const state = describeFormState(compiled, {
      values: {
        f_rows: [
          { f_row_key: 'r1', f_qty: 1 },
          { f_row_key: 'r2', f_qty: -1 },
        ],
      },
      overlay: overlayOf({ f_row_key: 'masked' }),
    });
    expect(state.report.rules.map((rule) => [rule.rowKey, rule.status])).toEqual([
      [undefined, 'PASS'],
      [undefined, 'FAIL'],
    ]);
    expect(state.blockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_row_check',
        fieldId: 'f_qty',
        messageKey: 'm.r_row_check',
      },
    ]);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('keeps an undecided requirement open beside a row where it does not apply', () => {
    const compiled = schema(ROW_FIELDS, [
      itemRule('r_row_required', 'required', 'f_qty', compare('>', path('$it.f_qty'), integer(0))),
    ]);
    const state = describeFormState(compiled, {
      values: {
        f_rows: [{ f_row_key: 'r1', f_qty: 0 }, { f_row_key: 'r2' }],
      },
      overlay: overlayOf({ f_row_key: 'masked' }),
    });
    expect(state.report.rules.map((rule) => [rule.rowKey, rule.status])).toEqual([
      [undefined, 'FAIL'],
      [undefined, 'UNKNOWN'],
    ]);
    expect(state.undeterminedChecks).toEqual([
      {
        kind: 'required',
        fieldId: 'f_qty',
        messageKey: 'm.r_row_required',
      },
    ]);
    expect(state.verdict).toBe('UNDETERMINED');
  });

  it('keeps a readable sibling row decided beside a redacted row member', () => {
    const compiled = schema(ROW_FIELDS, [
      itemRule('r_row_check', 'validate', 'f_qty', compare('>', path('$it.f_qty'), integer(0))),
    ]);
    const state = describeFormState(compiled, {
      values: {
        f_rows: [
          { f_row_key: 'r1', f_qty: 3, f_note: 'one' },
          { f_row_key: 'r2', f_qty: -1, f_note: 'two' },
        ],
      },
      overlay: overlayOf({}),
      redacted: [{ fieldId: 'f_qty', rowKey: 'r1' }],
    });
    // Redaction is the server's handoff for the row it names, not a reason to erase the readable
    // sibling's decided failure. The report answers per row and readiness keeps both facts.
    expect(state.report.rules.map((rule) => [rule.rowKey, rule.status])).toEqual([
      ['r1', 'DEFERRED'],
      ['r2', 'FAIL'],
    ]);
    expect(state.blockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_row_check',
        fieldId: 'f_qty',
        rowKey: 'r2',
        messageKey: 'm.r_row_check',
      },
    ]);
    expect(state.hasDeferredChecks).toBe(true);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('withholds the redacted row cell and its element, and delivers the sibling', () => {
    // The same per-row answer has to reach every surface that states a value: the report, the
    // member's row entries, the container's row elements and the container's own payload. A cell
    // the server holds appears in none of them, and the sibling row appears in all of them
    // (`[ACCESS-3.1.2]`, `[ACCESS-1.3.4]`).
    const MARKER = 4242;
    const compiled = schema(ROW_FIELDS, [
      itemRule('r_row_check', 'validate', 'f_qty', compare('>', path('$it.f_qty'), integer(0))),
    ]);
    const state = describeFormState(compiled, {
      values: {
        f_rows: [
          { f_row_key: 'r1', f_qty: MARKER, f_note: 'one' },
          { f_row_key: 'r2', f_qty: -1, f_note: 'two' },
        ],
      },
      overlay: overlayOf({}),
      redacted: [{ fieldId: 'f_qty', rowKey: 'r1' }],
    });
    const qty = state.fields.find((field) => field.fieldId === 'f_qty');
    expect(qty?.rows?.map((row) => [row.rowKey, row.value])).toEqual([
      ['r1', { kind: 'withheld', reason: 'redacted' }],
      ['r2', { kind: 'value', value: -1 }],
    ]);
    const rows = state.fields.find((field) => field.fieldId === 'f_rows');
    // The element a row carries is one value, so it is withheld for the row the server holds.
    expect(rows?.rows?.map((row) => [row.rowKey, row.value.kind])).toEqual([
      ['r1', 'withheld'],
      ['r2', 'value'],
    ]);
    // The container's own payload carries that cell, so it is not stated either.
    expect(rows?.value).toEqual({ kind: 'withheld', reason: 'hidden' });
    // Both rows stay addressable: a key is the row's identity and its own answer decides it.
    expect(rows?.addressableRows).toEqual(['r1', 'r2']);
    expect(JSON.stringify(state)).not.toContain(String(MARKER));
  });

  it('does not spell a natural key redacted for one row', () => {
    const state = describeFormState(schema(ROW_FIELDS, []), {
      values: {
        f_rows: [
          { f_row_key: 'MARKER-redacted-key', f_qty: 3, f_note: 'one' },
          { f_row_key: 'r2', f_qty: 4, f_note: 'two' },
        ],
      },
      overlay: overlayOf({}),
      redacted: [{ fieldId: 'f_row_key', rowKey: 'MARKER-redacted-key' }],
    });
    const rows = state.fields.find((field) => field.fieldId === 'f_rows');
    expect(rows?.rowAddressing).toBe('unsupported');
    expect(rows?.addressableRows).toEqual([]);
    expect(JSON.stringify(state)).not.toContain('MARKER-redacted-key');
  });

  it('does not spell a row-redacted duplicate key in a session refusal', () => {
    const engine = createEngine(schema(ROW_FIELDS, []), {
      input: {
        values: {
          f_rows: [{ f_row_key: 'MARKER-duplicate-key', f_qty: 3, f_note: 'one' }],
        },
        overlay: overlayOf({}),
        redacted: [{ fieldId: 'f_row_key', rowKey: 'MARKER-duplicate-key' }],
      },
      ports: {},
    });
    const outcome = engine.append(
      'f_rows',
      { f_row_key: 'MARKER-duplicate-key', f_qty: 4, f_note: 'two' },
      'system',
    );
    expect(outcome).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_rows',
    });
    expect(JSON.stringify(outcome)).not.toContain('MARKER-duplicate-key');
  });

  it('drops a message payload that would serialize a partially redacted row', () => {
    const compiled = schema(ROW_FIELDS, [
      {
        ...itemRule('r_row_check', 'validate', 'f_qty', TRUE),
        params: { row: path('$it') },
      },
    ]);
    const state = describeFormState(compiled, {
      values: {
        f_rows: [
          { f_row_key: 'r1', f_qty: 3, f_note: 'MARKER-payload-row' },
          { f_row_key: 'r2', f_qty: 4, f_note: 'visible' },
        ],
      },
      overlay: overlayOf({}),
      redacted: [{ fieldId: 'f_note', rowKey: 'r1' }],
    });
    const [first, second] = state.report.rules;
    // The visible sibling may carry its whole row. The redacted row must state no payload at all,
    // rather than presenting the removal of `f_note` as though it were genuine absence.
    expect(first?.status).toBe('PASS');
    expect(first?.params).toBeUndefined();
    expect(second?.params).toEqual({
      row: { f_row_key: 'r2', f_qty: 4, f_note: 'visible' },
    });
  });

  it('defers a nested container payload only for its redacted outer row', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_key' },
        fields: [
          { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_inner',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_inner_key' },
            fields: [
              { fieldId: 'f_inner_key', primitive: 'string', control: 'text' },
              { fieldId: 'f_secret', primitive: 'string', control: 'text' },
            ],
          },
        ],
      },
    ];
    const compiled = schema(fields, [
      itemRule(
        'r_row_check',
        'validate',
        'f_inner',
        compare('>', { kind: 'call', op: 'len', args: [path('$it.f_inner')] }, integer(0)),
      ),
    ]);
    const state = describeFormState(compiled, {
      values: {
        f_rows: [
          {
            f_row_key: 'r1',
            f_inner: [{ f_inner_key: 'i1', f_secret: 'MARKER-nested-row' }],
          },
          {
            f_row_key: 'r2',
            f_inner: [{ f_inner_key: 'i2', f_secret: 'visible' }],
          },
        ],
      },
      overlay: overlayOf({}),
      redacted: [{ fieldId: 'f_secret', rowKey: 'r1' }],
    });
    expect(state.report.rules.map((rule) => [rule.rowKey, rule.status])).toEqual([
      ['r1', 'DEFERRED'],
      ['r2', 'PASS'],
    ]);
    expect(JSON.stringify(state)).not.toContain('MARKER-nested-row');
  });

  it('withholds every member beneath a row-redacted record', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_key' },
        fields: [
          { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_box',
            primitive: 'record',
            fields: [{ fieldId: 'f_secret', primitive: 'string', control: 'text' }],
          },
        ],
      },
    ];
    const state = describeFormState(schema(fields, []), {
      values: {
        f_rows: [
          { f_row_key: 'r1', f_box: { f_secret: 'MARKER-row-record' } },
          { f_row_key: 'r2', f_box: { f_secret: 'visible' } },
        ],
      },
      overlay: overlayOf({}),
      redacted: [{ fieldId: 'f_box', rowKey: 'r1' }],
    });
    const secret = state.fields.find((field) => field.fieldId === 'f_secret');
    expect(secret?.rows?.map((row) => [row.rowKey, row.value])).toEqual([
      ['r1', { kind: 'withheld', reason: 'redacted' }],
      ['r2', { kind: 'value', value: 'visible' }],
    ]);
    expect(JSON.stringify(state)).not.toContain('MARKER-row-record');
  });

  it('withholds an alternative target whose own row is redacted', () => {
    const access = createAccessWindow(
      ROW_FIELDS,
      {
        values: {
          f_rows: [
            { f_row_key: 'r1', f_qty: 3, f_note: 'one' },
            { f_row_key: 'r2', f_qty: -1, f_note: 'two' },
          ],
        },
        overlay: overlayOf({}),
        redacted: [{ fieldId: 'f_qty', rowKey: 'r1' }],
      },
      {},
    );
    expect(access.target({ fieldId: 'f_qty', rowKey: 'r1' })).toBe('withheld');
    expect(access.target({ fieldId: 'f_qty', rowKey: 'r2' })).toBe('writable');
  });

  it('does not defer an array rule when a different member is redacted', () => {
    const compiled = schema(ROW_FIELDS, [
      itemRule('r_row_check', 'validate', 'f_qty', compare('>', path('$it.f_qty'), integer(0))),
    ]);
    const state = describeFormState(compiled, {
      values: {
        f_rows: [
          { f_row_key: 'r1', f_qty: 3, f_note: 'one' },
          { f_row_key: 'r2', f_qty: -1, f_note: 'two' },
        ],
      },
      overlay: overlayOf({}),
      redacted: [{ fieldId: 'f_note' }],
    });
    // The rule reads only `f_qty`, so a redacted `f_note` is no reason to erase either row's
    // answer. The readable second row still fails and blocks; no read of this rule deferred.
    expect(state.report.rules.map((rule) => [rule.rowKey, rule.status])).toEqual([
      ['r1', 'PASS'],
      ['r2', 'FAIL'],
    ]);
    expect(state.blockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_row_check',
        fieldId: 'f_qty',
        rowKey: 'r2',
        messageKey: 'm.r_row_check',
      },
    ]);
    expect(state.hasDeferredChecks).toBe(false);
    expect(state.verdict).toBe('BLOCKED');
  });
});

/**
 * A declared entry count is a fact about the rows, not about their cells.
 *
 * A row whose key this device may state already names itself, so a payload that withholds one
 * member cannot hide how many rows it delivered: the count is the same fact the identity
 * surfaces state (`[ACCESS-1.3.4]`). A row whose key the device may not state names nothing, so
 * the length stays withheld with the rows and the bound decides nothing.
 */
describe('a partially withheld container counts the rows it addresses', () => {
  const boundedRows = (): readonly CompiledField[] => [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      minItems: 2,
      maxItems: 2,
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
      ],
    },
  ];
  const values = {
    f_rows: [
      { f_row_key: 'row-key-1', f_qty: 1, f_note: 'one' },
      { f_row_key: 'row-key-2', f_qty: 2, f_note: 'two' },
      { f_row_key: 'row-key-3', f_qty: 3, f_note: 'three' },
    ],
  };

  it('counts the rows of a container that withholds a member', () => {
    const state = describeFormState(schema(boundedRows(), []), {
      values,
      overlay: overlayOf({ f_note: 'write_only' }),
    });
    const rows = state.fields.find((field) => field.fieldId === 'f_rows');
    expect(rows?.value).toEqual({ kind: 'withheld', reason: 'hidden' });
    expect(rows?.addressableRows).toEqual(['row-key-1', 'row-key-2', 'row-key-3']);
    expect(rows?.cardinality).toEqual({ kind: 'aboveMax', count: 3, maxItems: 2 });
    expect(state.blockers).toEqual([
      { kind: 'cardinality', fieldId: 'f_rows', bound: 'maxItems', count: 3, limit: 2 },
    ]);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('states no count when the key of every row is unstateable', () => {
    const state = describeFormState(schema(boundedRows(), []), {
      values,
      overlay: overlayOf({ f_row_key: 'write_only' }),
    });
    const rows = state.fields.find((field) => field.fieldId === 'f_rows');
    expect(rows?.addressableRows).toEqual([]);
    expect(rows?.cardinality).toEqual({ kind: 'undetermined', minItems: 2, maxItems: 2 });
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
    expect(JSON.stringify(state)).not.toContain('row-key-1');
  });

  it('states no count when a computed container’s own access withholds it', () => {
    const state = describeFormState(
      schema(boundedRows(), [
        {
          ruleId: 'r_rows',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_rows',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'array', value: values['f_rows'] },
        },
      ]),
      { values: {}, overlay: overlayOf({ f_rows: 'hidden' }) },
    );
    const rows = state.fields.find((field) => field.fieldId === 'f_rows');
    expect(rows?.value).toEqual({ kind: 'withheld', reason: 'hidden' });
    expect(rows?.addressableRows).toEqual([]);
    expect(rows?.cardinality).toEqual({ kind: 'undetermined', minItems: 2, maxItems: 2 });
    expect(state.blockers).toEqual([]);
    expect(JSON.stringify(state)).not.toContain('row-key-1');
  });
});

describe('a gate and a screen answer their own way', () => {
  const gate = (policy: 'block' | 'warn' | 'defer' | undefined): CompiledRule => ({
    ruleId: 'r_gate',
    kind: 'gate',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'm.gate',
    expr: TRUE,
    gate: {
      hard: false,
      items: [{ itemId: 'i_secret', messageKey: 'm.item', expr: FAILING_OVER_SECRET }],
      ...(policy === undefined ? {} : { onReadOnlyError: policy }),
    },
  });

  it.each([
    ['block', 'BLOCKED'],
    ['warn', 'SUBMIT'],
    ['defer', 'SUBMIT'],
  ] as const)('lets a %s policy decide an access-caused gate', (policy, verdict) => {
    const compiled = schema(FIELDS, [gate(policy)]);
    const state = describeFormState(compiled, {
      values: { f_secret: 'open' },
      overlay: overlayOf({ f_secret: 'masked' }),
    });
    expect(state.verdict).toBe(verdict);
    // Only a policy that defers leaves a handoff; the button policy stays silent.
    expect(state.hasDeferredChecks).toBe(policy === 'defer');
  });

  it.each(['warn', 'defer'] as const)(
    'does not mistake a gate engine error beside a refusal for an access-only outcome under %s',
    (policy) => {
      const broken = gate(policy);
      const declaration = broken.gate;
      const item = declaration?.items[0];
      if (declaration === undefined || item === undefined) {
        throw new Error('the gate fixture declares an item');
      }
      const withError: CompiledRule = {
        ...broken,
        gate: {
          ...declaration,
          items: [
            {
              ...item,
              expr: and(path('f_secret'), {
                kind: 'call',
                op: 'len',
                args: [path('f_count')],
              }),
            },
          ],
        },
      };
      const state = describeFormState(schema(FIELDS, [withError]), {
        values: { f_secret: 'open', f_count: 1 },
        overlay: overlayOf({ f_secret: 'masked' }),
      });
      expect(state.report.diagnostics).toContainEqual(
        expect.objectContaining({ code: 'ENGINE_ERROR', ruleId: 'r_gate', itemId: 'i_secret' }),
      );
      expect(state.undeterminedChecks).toEqual([
        { kind: 'gate', gateId: 'r_gate', itemId: 'i_secret' },
      ]);
      expect(state.verdict).toBe('UNDETERMINED');
    },
  );

  it('keeps the server handoff when a warn gate read a redacted input', () => {
    const base = gate('warn');
    const declaration = base.gate;
    const item = declaration?.items[0];
    if (declaration === undefined || item === undefined) {
      throw new Error('the gate fixture declares an item');
    }
    const mixed: CompiledRule = {
      ...base,
      gate: {
        ...declaration,
        items: [{ ...item, expr: and(item.expr, path('f_flag')) }],
      },
    };
    const state = describeFormState(schema(FIELDS, [mixed]), {
      values: { f_secret: 'open', f_flag: true },
      overlay: overlayOf({ f_secret: 'masked' }),
      redacted: [{ fieldId: 'f_flag' }],
    });
    expect(state.report.rules.find((rule) => rule.ruleId === 'r_gate')?.status).toBe('PASS');
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
    expect(state.hasDeferredChecks).toBe(true);
  });

  it('does not attribute an unfilled item message parameter to the gate decision', () => {
    const base = gate('warn');
    const declaration = base.gate;
    const item = declaration?.items[0];
    if (declaration === undefined || item === undefined) {
      throw new Error('the gate fixture declares an item');
    }
    const parameterised: CompiledRule = {
      ...base,
      gate: {
        ...declaration,
        items: [{ ...item, params: { note: path('f_text') } }],
      },
    };
    const state = describeFormState(schema(FIELDS, [parameterised]), {
      values: { f_secret: 'open' },
      overlay: overlayOf({ f_secret: 'masked' }),
    });
    expect(state.report.rules.find((rule) => rule.ruleId === 'r_gate')?.status).toBe('PASS');
    // Payload still counts as a considered read in the sealed access projection; only its
    // readiness attribution is suppressed.
    expect(state.report.access).toEqual([
      { fieldId: 'f_secret', access: 'masked' },
      { fieldId: 'f_text', access: 'read_write' },
    ]);
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('does not attribute a redacted item message parameter to the gate handoff', () => {
    const base = gate('warn');
    const declaration = base.gate;
    const item = declaration?.items[0];
    if (declaration === undefined || item === undefined) {
      throw new Error('the gate fixture declares an item');
    }
    const parameterised: CompiledRule = {
      ...base,
      gate: {
        ...declaration,
        items: [{ ...item, params: { note: path('f_flag') } }],
      },
    };
    const state = describeFormState(schema(FIELDS, [parameterised]), {
      values: { f_secret: 'open', f_flag: true },
      overlay: overlayOf({ f_secret: 'masked' }),
      redacted: [{ fieldId: 'f_flag' }],
    });
    expect(state.report.rules.find((rule) => rule.ruleId === 'r_gate')?.status).toBe('PASS');
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
    expect(state.hasDeferredChecks).toBe(false);
  });

  it('does not attribute an item message engine error to the gate decision', () => {
    const base = gate('warn');
    const declaration = base.gate;
    const item = declaration?.items[0];
    if (declaration === undefined || item === undefined) {
      throw new Error('the gate fixture declares an item');
    }
    const parameterised: CompiledRule = {
      ...base,
      gate: {
        ...declaration,
        items: [
          {
            ...item,
            params: {
              note: { kind: 'call', op: 'len', args: [path('f_count')] },
            },
          },
        ],
      },
    };
    const state = describeFormState(schema(FIELDS, [parameterised]), {
      values: { f_secret: 'open', f_count: 1 },
      overlay: overlayOf({ f_secret: 'masked' }),
    });
    expect(state.report.rules.find((rule) => rule.ruleId === 'r_gate')?.status).toBe('PASS');
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('keeps a readable gap open when a defer gate also met a refusal', () => {
    const base = gate('defer');
    const declaration = base.gate;
    const denied = declaration?.items[0];
    if (declaration === undefined || denied === undefined) {
      throw new Error('the gate fixture declares an item');
    }
    const mixed: CompiledRule = {
      ...base,
      gate: {
        ...declaration,
        items: [denied, { itemId: 'i_missing', messageKey: 'm.missing', expr: path('f_flag') }],
      },
    };
    const state = describeFormState(schema(FIELDS, [mixed]), {
      values: { f_secret: 'open' },
      overlay: overlayOf({ f_secret: 'masked' }),
    });
    // The policy still owns the sealed report's access response. It must not erase the separate
    // readable gap from readiness: missing input wins the mixed-cause tie.
    expect(state.report.rules.find((rule) => rule.ruleId === 'r_gate')?.status).toBe('DEFERRED');
    expect(state.undeterminedChecks).toContainEqual({
      kind: 'gate',
      gateId: 'r_gate',
      itemId: 'i_missing',
    });
    expect(state.verdict).toBe('UNDETERMINED');
  });

  it('keeps an access-caused screen from opening a question for the respondent', () => {
    const compiled = schema(FIELDS, [
      fieldRule('r_screen', 'screen', 'f_text', FAILING_OVER_SECRET),
    ]);
    const state = describeFormState(compiled, {
      values: { f_secret: 'open' },
      overlay: overlayOf({ f_secret: 'masked' }),
    });
    expect(state.report.screens?.['r_screen']?.outcome).toBe('UNKNOWN');
    // The screen states the refusal as its own reason, keeps the report's outcome, and readiness
    // asks the respondent nothing (`RULES-2.1.3`).
    expect(state.report.screens?.['r_screen']?.reasons.map((reason) => reason.code)).toContain(
      'ACCESS_DENIED',
    );
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('does not mistake a screen engine error beside a refusal for an access-only outcome', () => {
    const compiled = schema(FIELDS, [
      fieldRule(
        'r_screen',
        'screen',
        'f_text',
        and(path('f_secret'), { kind: 'call', op: 'len', args: [path('f_count')] }),
      ),
    ]);
    const state = describeFormState(compiled, {
      values: { f_secret: 'open', f_count: 1 },
      overlay: overlayOf({ f_secret: 'masked' }),
    });
    expect(state.report.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'ENGINE_ERROR', ruleId: 'r_screen' }),
    );
    expect(state.undeterminedChecks).toEqual([
      { kind: 'screen', screenId: 'r_screen', messageKey: 'm.r_screen' },
    ]);
    expect(state.verdict).toBe('UNDETERMINED');
  });
});

describe('a held option the device may not judge is not a blocker', () => {
  it('leaves the code available when its condition reads a masked value', () => {
    const plan: CompiledField = {
      fieldId: 'f_plan',
      primitive: 'string',
      control: 'select',
      options: [
        {
          code: 'gold',
          labelKey: 'm.gold',
          availableWhen: compare('==', path('f_secret'), string('open')),
          unavailableMessageKey: 'm.reason',
        },
        { code: 'bronze', labelKey: 'm.bronze' },
      ],
    };
    const compiled = schema([...FIELDS, plan], []);
    const state = describeFormState(compiled, {
      values: { f_plan: 'gold', f_secret: 'open' },
      overlay: overlayOf({ f_secret: 'masked' }),
    });
    expect(state.blockers).toEqual([]);
    expect(state.undeterminedChecks).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
    // The value is retained, exactly as it is for every availability answer.
    expect(state.fields.find((field) => field.fieldId === 'f_plan')?.value).toEqual({
      kind: 'value',
      value: 'gold',
    });
  });
});

describe("a session keeps a replayed rule's cause", () => {
  it('does not lose a skipped rule across a pass that did not evaluate it', () => {
    // A session evaluates only the closure a change reaches and replays the rest. The causes of a
    // replayed rule are committed state's, so a pass that writes an unrelated field must not lose
    // them and start asking a question the base had skipped.
    const compiled: CompiledSchema = {
      ...schema(FIELDS, [fieldRule('r_check', 'validate', 'f_text', FAILING_OVER_SECRET)]),
      schemaId: 'access_readiness_session',
    };
    const engine = createEngine(compiled, {
      input: { values: { f_secret: 'open' }, overlay: overlayOf({ f_secret: 'masked' }) },
      ports: {},
    });
    expect(engine.getFormState().verdict).toBe('SUBMIT');
    // The write reaches a rule of its own, so `r_check` is replayed from the session's cache.
    engine.setValue({ fieldId: 'f_text' }, 'typed', 'user');
    const after = engine.getFormState();
    expect(after.undeterminedChecks).toEqual([]);
    expect(after.skippedChecks).toEqual([{ kind: 'rule', ruleId: 'r_check', fieldId: 'f_text' }]);
    expect(after.verdict).toBe('SUBMIT');
    expect(after.report.rules.find((rule) => rule.ruleId === 'r_check')?.status).toBe('UNKNOWN');
  });
});

describe('a session replays a gate handoff', () => {
  it('keeps the server handoff after an unrelated write', () => {
    const mixed: CompiledRule = {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.gate',
      expr: TRUE,
      gate: {
        hard: false,
        onReadOnlyError: 'warn',
        items: [
          {
            itemId: 'i_secret',
            messageKey: 'm.item',
            expr: and(FAILING_OVER_SECRET, path('f_flag')),
          },
        ],
      },
    };
    const engine = createEngine(schema(FIELDS, [mixed]), {
      input: {
        values: { f_secret: 'open', f_flag: true },
        overlay: overlayOf({ f_secret: 'masked' }),
        redacted: [{ fieldId: 'f_flag' }],
      },
      ports: {},
    });
    expect(engine.getFormState().hasDeferredChecks).toBe(true);
    engine.setValue({ fieldId: 'f_text' }, 'typed', 'user');
    const after = engine.getFormState();
    expect(after.report.rules.find((rule) => rule.ruleId === 'r_gate')?.status).toBe('PASS');
    expect(after.verdict).toBe('SUBMIT');
    expect(after.hasDeferredChecks).toBe(true);
  });
});

describe('the report and the wire vocabulary are untouched', () => {
  it('states the same report for a denied read as the derivation that reads it', () => {
    const compiled = schema(FIELDS, [
      fieldRule('r_check', 'validate', 'f_text', FAILING_OVER_SECRET),
    ]);
    const input = { values: { f_secret: 'open' }, overlay: overlayOf({ f_secret: 'masked' }) };
    const state = describeFormState(compiled, input);
    // Readiness is derived from the report, never written into it: the rule result states exactly
    // the members the sealed contract always carried, and no member for the disposition.
    const [result] = state.report.rules;
    expect(result).toMatchObject({ ruleId: 'r_check', status: 'UNKNOWN', severity: 'block' });
    expect(Object.keys(result ?? {})).not.toContain('skipped');
    // The projection states the declarations the rule's own reads considered, and nothing else.
    expect(state.report.access).toEqual([{ fieldId: 'f_secret', access: 'masked' }]);
  });
});
