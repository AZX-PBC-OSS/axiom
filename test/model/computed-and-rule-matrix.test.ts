import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  checkWrite,
  describeFormState,
  evaluate,
  evaluateGate,
  gateInputHash,
  gateItemsOf,
  submissionVerdict,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledSchema,
  EvaluationInput,
  EvaluationReport,
  FormFieldState,
  FormRowState,
  FormState,
  GateOverride,
  RuleKind,
  RuleResult,
} from '@azx-pbc/axiom-runtime';

/**
 * Composition across rule kinds and scopes, and computed fields as first-class values.
 *
 * The matrix is derived from the two closed registries rather than from the implementation:
 * the six rule kinds the metaschema names (`validate`, `required`, `enabled`, `visible`,
 * `compute`, `defaultCompute`), the three scopes this proof exercises (`field`, `record`,
 * `item`) and the two severities (`block`, `warn`) — thirty-six cells. Every admitted cell
 * compiles twice and must state the same report result and `ruleHash`; every cell the compiler
 * refuses states the refusal and its reason instead of disappearing from the matrix.
 *
 * The named cases then compose the mechanisms the matrix cells are drawn from: a computation
 * feeding a validation, a gate and a screen; a computed value over each row of an array read by
 * record-scope `sum`/`count_where`; a default computation kept by an active override and
 * restored when the override is removed; a gate holding every item outcome beside an approved
 * override that settles its own gate alone; a hidden subject whose failing rule stops blocking;
 * a disabled control whose write is refused; and an undecided computation that propagates
 * `UNKNOWN` rather than `0` or `""`.
 *
 * All documents are built in memory. The doors are the public ones: `compile`, `evaluate`,
 * `describeFormState`, `submissionVerdict`, `evaluateGate` and the write predicate a control
 * and the engine share.
 */

/** The overlay that makes a field writable, so an `enabled` rule is what disables it. */
const READ_WRITE: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_write',
  rules: [],
};

const MESSAGES = {
  'msg.ok': { en: 'ok' },
  'msg.required': { en: 'required' },
  'msg.gate': { en: 'gate' },
  'msg.screen': { en: 'screen' },
  'msg.reason': { en: 'needs review' },
} as const;

/** The members of a `defaultCompute` override record, `RULES-2.1.8`. */
const OVERRIDE_MEMBERS = [
  { fieldId: 'f_o_original', primitive: 'string', control: 'text' },
  { fieldId: 'f_o_reason', primitive: 'string', control: 'text' },
  { fieldId: 'f_o_note', primitive: 'string', control: 'text' },
  { fieldId: 'f_o_actor', primitive: 'string', control: 'text' },
] as const;

/** The same members on a row, so an item `defaultCompute` has a sibling override. */
const ROW_OVERRIDE_MEMBERS = [
  { fieldId: 'f_r_original', primitive: 'string', control: 'text' },
  { fieldId: 'f_r_reason', primitive: 'string', control: 'text' },
  { fieldId: 'f_r_note', primitive: 'string', control: 'text' },
  { fieldId: 'f_r_actor', primitive: 'string', control: 'text' },
] as const;

const FIELDS: readonly Record<string, unknown>[] = [
  { fieldId: 'f_num', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_text', primitive: 'string', control: 'text' },
  { fieldId: 'f_gate', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_a', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_b', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_c', primitive: 'integer', control: 'integer' },
  // Declared and never supplied: a rule that reads one of these decides nothing.
  { fieldId: 'f_absent', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_absent_text', primitive: 'string', control: 'text' },
  { fieldId: 'f_note', primitive: 'string', control: 'text' },
  { fieldId: 'f_default', primitive: 'string', control: 'text' },
  { fieldId: 'f_override', primitive: 'record', fields: OVERRIDE_MEMBERS },
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
      { fieldId: 'f_row_override', primitive: 'record', fields: ROW_OVERRIDE_MEMBERS },
    ],
  },
];

/** A well-formed authored document: the same fields and messages in every case. */
function documentWith(
  rules: readonly Record<string, unknown>[],
  extra: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> {
  return {
    schemaId: 'test_rule_matrix',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    messages: MESSAGES,
    rules,
    ...extra,
  };
}

function sourceOf(document: Readonly<Record<string, unknown>>): string {
  return JSON.stringify(document);
}

function compileAccepted(source: string): CompiledSchema {
  const result = compile(source);
  if (!result.ok) {
    throw new Error(
      `the document was refused:\n${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} at ${diagnostic.path}: ${diagnostic.detail}`)
        .join('\n')}`,
    );
  }
  return result.schema;
}

function ruleOf(report: Pick<EvaluationReport, 'rules'>, ruleId: string): RuleResult {
  const found = report.rules.find((result) => result.ruleId === ruleId);
  if (found === undefined) throw new Error(`the report states no rule \`${ruleId}\``);
  return found;
}

function resultsOf(report: Pick<EvaluationReport, 'rules'>, ruleId: string): readonly RuleResult[] {
  const found = report.rules.filter((result) => result.ruleId === ruleId);
  if (found.length === 0) throw new Error(`the report states no result for rule \`${ruleId}\``);
  return found;
}

function fieldOf(state: FormState, fieldId: string): FormFieldState {
  const found = state.fields.find((field) => field.fieldId === fieldId);
  if (found === undefined) throw new Error(`the form state declares no field \`${fieldId}\``);
  return found;
}

function rowOf(field: FormFieldState, rowKey: string | number): FormRowState {
  const found = (field.rows ?? []).find((row) => row.rowKey === rowKey);
  if (found === undefined)
    throw new Error(`field \`${field.fieldId}\` states no row \`${rowKey}\``);
  return found;
}

function gateItemOf(report: EvaluationReport, gateId: string, itemId: string) {
  const found = gateItemsOf(report.gates?.[gateId]).find((item) => item.itemId === itemId);
  if (found === undefined) throw new Error(`gate \`${gateId}\` states no item \`${itemId}\``);
  return found;
}

type MatrixKind = Exclude<RuleKind, 'gate' | 'screen'>;
type MatrixScope = 'field' | 'record' | 'item';
type MatrixSeverity = 'block' | 'warn';

interface MatrixCell {
  readonly kind: MatrixKind;
  readonly scope: MatrixScope;
  readonly severity: MatrixSeverity;
  readonly ruleId: string;
}

const MATRIX_KINDS: readonly MatrixKind[] = [
  'validate',
  'required',
  'enabled',
  'visible',
  'compute',
  'defaultCompute',
];
const MATRIX_SCOPES: readonly MatrixScope[] = ['field', 'record', 'item'];
const MATRIX_SEVERITIES: readonly MatrixSeverity[] = ['block', 'warn'];

/** An identifier is lower-case, so the kind's spelling cannot leak capital letters into it. */
function ruleIdOf(kind: MatrixKind, scope: MatrixScope, severity: MatrixSeverity): string {
  return `r_${kind.toLowerCase()}_${scope}_${severity}`;
}

function matrixCells(): readonly MatrixCell[] {
  return MATRIX_KINDS.flatMap((kind) =>
    MATRIX_SCOPES.flatMap((scope) =>
      MATRIX_SEVERITIES.map((severity) => ({
        kind,
        scope,
        severity,
        ruleId: ruleIdOf(kind, scope, severity),
      })),
    ),
  );
}

/**
 * One rule for a matrix cell.
 *
 * `record`-scope writers name the field they write: the metaschema admits `fieldId` there and
 * the compiler reads it as the write target. Without one a writer has no field to own, so the
 * only record-scope writer with a consequence is the one that names its target.
 */
function ruleFor(cell: MatrixCell): Record<string, unknown> {
  const base = {
    ruleId: cell.ruleId,
    kind: cell.kind,
    scope: cell.scope,
    severity: cell.severity,
    evaluateOn: 'client',
  };
  switch (cell.kind) {
    case 'validate':
      return {
        ...base,
        messageKey: 'msg.ok',
        ...(cell.scope === 'record'
          ? { expr: 'f_num > 10' }
          : cell.scope === 'item'
            ? { fieldId: 'f_rows', targetFieldId: 'f_qty', expr: '$it.f_qty > 0' }
            : { fieldId: 'f_text', expr: 'f_num > 10' }),
      };
    case 'required':
      return {
        ...base,
        messageKey: 'msg.required',
        ...(cell.scope === 'item'
          ? { fieldId: 'f_rows', targetFieldId: 'f_qty', expr: 'true' }
          : { fieldId: 'f_text', expr: 'true' }),
      };
    case 'enabled':
    case 'visible':
      return {
        ...base,
        ...(cell.scope === 'record'
          ? { fieldIds: ['f_text'], expr: 'f_gate' }
          : cell.scope === 'item'
            ? { fieldId: 'f_rows', targetFieldId: 'f_qty', expr: '$it.f_flag' }
            : { fieldId: 'f_text', expr: 'f_gate' }),
      };
    case 'compute':
      return {
        ...base,
        ...(cell.scope === 'item'
          ? { fieldId: 'f_rows', targetFieldId: 'f_total', expr: '$it.f_qty * 2' }
          : { fieldId: 'f_a', expr: 'f_num + 1' }),
      };
    case 'defaultCompute':
      return {
        ...base,
        ...(cell.scope === 'item'
          ? {
              fieldId: 'f_rows',
              targetFieldId: 'f_total',
              overrideFieldId: 'f_row_override',
              expr: '$it.f_qty * 2',
            }
          : { fieldId: 'f_default', overrideFieldId: 'f_override', expr: '"draft"' }),
      };
    default:
      throw new Error(`the matrix has no rule for kind \`${String(cell.kind)}\``);
  }
}

/** The values that make a cell's rule decide what the cell asserts. */
function valuesFor(cell: MatrixCell): Readonly<Record<string, unknown>> {
  switch (cell.kind) {
    case 'validate':
      return { f_num: 5, f_rows: [{ f_key: 'a', f_qty: 0, f_flag: false }] };
    case 'required':
      return { f_rows: [{ f_key: 'a', f_flag: true }] };
    case 'enabled':
      return { f_gate: false, f_rows: [{ f_key: 'a', f_qty: 1, f_flag: false }] };
    case 'visible':
      return { f_gate: false, f_rows: [{ f_key: 'a', f_qty: 1, f_flag: true }] };
    case 'compute':
      return {
        f_num: 2,
        f_a: 99,
        f_rows: [{ f_key: 'a', f_qty: 3, f_total: 999 }],
      };
    case 'defaultCompute':
      return { f_default: 'typed', f_rows: [{ f_key: 'a', f_qty: 3, f_total: 999 }] };
  }
}

/** The consequence the cell's registry row promises, asserted against the public state. */
function expectConsequence(cell: MatrixCell, result: RuleResult, state: FormState): void {
  expect(result.severity).toBe(cell.severity);
  switch (cell.kind) {
    case 'validate': {
      expect(result.status).toBe('FAIL');
      if (cell.severity === 'block') {
        expect(state.verdict).toBe('BLOCKED');
        expect(state.blockers).toContainEqual(
          expect.objectContaining({ kind: 'rule', ruleId: cell.ruleId }),
        );
      } else {
        expect(state.verdict).toBe('SUBMIT');
        expect(state.blockers).toEqual([]);
      }
      return;
    }
    case 'required': {
      expect(result.status).toBe('PASS');
      const targetId = cell.scope === 'item' ? 'f_qty' : 'f_text';
      const subject =
        cell.scope === 'item' ? rowOf(fieldOf(state, targetId), 'a') : fieldOf(state, targetId);
      expect(subject.required).toBe(true);
      expect(subject.missingRequired).toBe('missing');
      if (cell.severity === 'block') {
        expect(state.verdict).toBe('BLOCKED');
        expect(state.blockers).toContainEqual(
          expect.objectContaining({ kind: 'required', fieldId: targetId }),
        );
      } else {
        expect(state.verdict).toBe('SUBMIT');
        expect(state.blockers).toEqual([]);
        expect(subject.requiredSeverity).toBe('warn');
      }
      return;
    }
    case 'enabled': {
      expect(result.status).toBe('FAIL');
      const subject =
        cell.scope === 'item' ? rowOf(fieldOf(state, 'f_qty'), 'a') : fieldOf(state, 'f_text');
      expect(fieldOf(state, cell.scope === 'item' ? 'f_qty' : 'f_text').access).toBe('read_write');
      expect(subject.enabled).toBe(false);
      expect(state.verdict).toBe('SUBMIT');
      return;
    }
    case 'visible': {
      expect(result.status).toBe('FAIL');
      expect(fieldOf(state, 'f_text').visible).toBe(false);
      expect(state.verdict).toBe('SUBMIT');
      return;
    }
    case 'compute': {
      expect(result.status).toBe('PASS');
      if (cell.scope === 'item') {
        expect(result.value).toBe(6);
        expect(rowOf(fieldOf(state, 'f_total'), 'a').computation).toEqual({
          kind: 'value',
          value: 6,
        });
      } else {
        expect(result.value).toBe(3);
        expect(fieldOf(state, 'f_a').computation).toEqual({ kind: 'value', value: 3 });
      }
      return;
    }
    case 'defaultCompute': {
      expect(result.status).toBe('PASS');
      if (cell.scope === 'item') {
        expect(result.value).toBe(6);
        expect(rowOf(fieldOf(state, 'f_total'), 'a').computation).toEqual({
          kind: 'value',
          value: 6,
        });
      } else {
        expect(result.value).toBe('draft');
        expect(fieldOf(state, 'f_default').computation).toEqual({
          kind: 'value',
          value: 'draft',
        });
      }
      return;
    }
  }
}

describe('every kind × scope × severity the registries admit', () => {
  it('draws the closed matrix of six kinds, three scopes and two severities', () => {
    expect(matrixCells()).toHaveLength(36);
  });

  it.each(matrixCells())('$kind at $scope scope with $severity severity', (cell) => {
    const source = sourceOf(documentWith([ruleFor(cell)]));
    const first = compile(source);
    const second = compile(source);

    // An item-scoped `visible` rule is refused: visibility decides a declaration, and a
    // per-row verdict has no report section, projection or binding that could act on it
    // (RULES-1.1.10). The refusal is the consequence, so the cell stays in the matrix.
    if (cell.kind === 'visible' && cell.scope === 'item') {
      expect(first.ok).toBe(false);
      expect(second.ok).toBe(false);
      if (first.ok) return;
      expect(
        first.diagnostics.map((diagnostic) => `${diagnostic.code}@${diagnostic.path}`),
      ).toEqual(['INVALID_RULE_SCOPE@$.rules[0].scope']);
      expect(first.diagnostics[0]?.detail).toContain('per-row verdict has no consumer');
      return;
    }

    if (!first.ok) {
      throw new Error(
        `${cell.kind}/${cell.scope}/${cell.severity} was refused: ${first.diagnostics
          .map((diagnostic) => `${diagnostic.code} at ${diagnostic.path}`)
          .join(', ')}`,
      );
    }
    if (!second.ok) {
      throw new Error(`${cell.kind}/${cell.scope}/${cell.severity} compiled once but not twice`);
    }

    const input: EvaluationInput = { values: valuesFor(cell), overlay: READ_WRITE };
    const reportA = evaluate(first.schema, input, {});
    const reportB = evaluate(second.schema, input, {});

    // The report's own identity and every rule's status and `ruleHash` must be the same
    // answer from two compiles of one document. The digest is a real SHA-256, so removing
    // the hash cannot make the stability assertion pass vacuously.
    expect(reportA.reportHash).toMatch(/^[0-9a-f]{64}$/);
    expect(reportB.reportHash).toBe(reportA.reportHash);
    expect(reportB.rules.map((result) => [result.ruleId, result.status, result.ruleHash])).toEqual(
      reportA.rules.map((result) => [result.ruleId, result.status, result.ruleHash]),
    );
    expect(ruleOf(reportA, cell.ruleId).ruleHash).toMatch(/^[0-9a-f]{64}$/);

    const result = ruleOf(reportA, cell.ruleId);
    const state = describeFormState(first.schema, input, {});
    expectConsequence(cell, result, state);

    // The admission door must agree with the derived state for the same record.
    const decision = submissionVerdict(first.schema, { values: valuesFor(cell) }, {});
    expect(decision.outcome).toBe(state.verdict);
  });
});

describe('readiness is the decided answer, and warn never blocks', () => {
  function validateDocument(
    severity: MatrixSeverity,
    expr: string,
    evaluateOn: 'client' | 'server',
  ) {
    const ruleId = `r_readiness_${severity}`;
    const schema = compileAccepted(
      sourceOf(
        documentWith([
          {
            ruleId,
            kind: 'validate',
            scope: 'record',
            severity,
            evaluateOn,
            messageKey: 'msg.ok',
            expr,
          },
        ]),
      ),
    );
    return { schema, ruleId };
  }

  it.each([
    { severity: 'block' as const, outcome: 'BLOCKED' as const },
    { severity: 'warn' as const, outcome: 'SUBMIT' as const },
  ])('a $severity validate failure answers $outcome', ({ severity, outcome }) => {
    const { schema, ruleId } = validateDocument(severity, 'false', 'client');
    const values = { f_num: 5 };
    const report = evaluate(schema, { values }, {});
    expect(ruleOf(report, ruleId).status).toBe('FAIL');
    expect(report.status).toBe(severity === 'block' ? 'FAIL' : 'PASS');

    const state = describeFormState(schema, { values }, {});
    expect(state.verdict).toBe(outcome);
    if (severity === 'block') {
      expect(state.blockers).toContainEqual(expect.objectContaining({ kind: 'rule', ruleId }));
    } else {
      expect(state.blockers).toEqual([]);
    }
    expect(submissionVerdict(schema, { values }, {}).outcome).toBe(outcome);
  });

  it.each([
    { severity: 'block' as const, outcome: 'UNDETERMINED' as const },
    { severity: 'warn' as const, outcome: 'SUBMIT' as const },
  ])('an undecided $severity validate answers $outcome', ({ severity, outcome }) => {
    const { schema, ruleId } = validateDocument(severity, 'f_absent > 0', 'client');
    const values = {};
    const report = evaluate(schema, { values }, {});
    expect(ruleOf(report, ruleId).status).toBe('UNKNOWN');

    const state = describeFormState(schema, { values }, {});
    expect(state.verdict).toBe(outcome);
    if (severity === 'block') {
      expect(state.undeterminedChecks).toContainEqual(
        expect.objectContaining({ kind: 'rule', ruleId }),
      );
      expect(state.blockers).toEqual([]);
    } else {
      expect(state.undeterminedChecks).toEqual([]);
    }
    expect(submissionVerdict(schema, { values }, {}).outcome).toBe(outcome);
  });

  it.each(['block' as const, 'warn' as const])(
    'a server-tier $severity validate is a deferred handoff, never a block',
    (severity) => {
      const { schema, ruleId } = validateDocument(severity, 'f_num > 0', 'server');
      const values = { f_num: 5 };
      const report = evaluate(schema, { values }, {});
      expect(ruleOf(report, ruleId).status).toBe('DEFERRED');

      const state = describeFormState(schema, { values }, {});
      expect(state.verdict).toBe('SUBMIT');
      expect(state.hasDeferredChecks).toBe(true);
      expect(state.undeterminedChecks).toEqual([]);

      const decision = submissionVerdict(schema, { values }, {});
      expect(decision.outcome).toBe('SUBMIT');
      if (decision.outcome !== 'SUBMIT') return;
      expect(decision.deferred).toBe(true);
    },
  );
});

describe('a visible rule hides its subject, and the hidden subject stops blocking', () => {
  const RULE_VISIBLE = 'r_hide_subject';
  const RULE_VALIDATE = 'r_validate_hidden_subject';

  function hiddenDocument(): CompiledSchema {
    return compileAccepted(
      sourceOf(
        documentWith([
          {
            ruleId: RULE_VISIBLE,
            kind: 'visible',
            scope: 'field',
            fieldId: 'f_text',
            severity: 'block',
            evaluateOn: 'client',
            expr: 'f_gate',
          },
          {
            ruleId: RULE_VALIDATE,
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_text',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'msg.ok',
            expr: 'false',
          },
        ]),
      ),
    );
  }

  it.each([
    { hidden: true, f_gate: false, outcome: 'SUBMIT' as const },
    { hidden: false, f_gate: true, outcome: 'BLOCKED' as const },
  ])('a hidden subject ($hidden) answers $outcome', ({ hidden, f_gate, outcome }) => {
    const schema = hiddenDocument();
    const values = { f_gate, f_text: 'x' };
    const state = describeFormState(schema, { values }, {});

    // The failure is still a fact in the report; hiding changes admission, not the finding.
    expect(ruleOf(state.report, RULE_VALIDATE).status).toBe('FAIL');
    expect(fieldOf(state, 'f_text').visible).toBe(!hidden);
    expect(state.verdict).toBe(outcome);
    if (hidden) {
      expect(state.blockers).toEqual([]);
    } else {
      expect(state.blockers).toContainEqual(
        expect.objectContaining({ kind: 'rule', ruleId: RULE_VALIDATE, fieldId: 'f_text' }),
      );
    }
    expect(submissionVerdict(schema, { values }, {}).outcome).toBe(outcome);
  });
});

describe('a disabled control cannot be written', () => {
  const disabledDocument = (): CompiledSchema =>
    compileAccepted(
      sourceOf(
        documentWith([
          {
            ruleId: 'r_enable_text',
            kind: 'enabled',
            scope: 'field',
            fieldId: 'f_text',
            severity: 'block',
            evaluateOn: 'client',
            expr: 'f_gate',
          },
        ]),
      ),
    );

  it.each([
    { f_gate: true, enabled: true, refusal: undefined },
    { f_gate: false, enabled: false, refusal: 'DISABLED' as const },
  ])(
    'an enabled rule answers enabled=$enabled when f_gate=$f_gate',
    ({ f_gate, enabled, refusal }) => {
      const schema = disabledDocument();
      const input: EvaluationInput = { values: { f_gate }, overlay: READ_WRITE };
      const state = describeFormState(schema, input, {});
      const subject = fieldOf(state, 'f_text');

      expect(subject.access).toBe('read_write');
      expect(subject.enabled).toBe(enabled);
      // The control's own answer is the predicate's input: a failing `enabled` rule refuses
      // the write with `DISABLED`, not with an access denial.
      const write = checkWrite({
        ref: { fieldId: 'f_text' },
        origin: 'user',
        access: subject.access,
        enabled: subject.enabled,
        primitive: 'string',
        item: false,
        changed: true,
      });
      expect(write?.code).toBe(refusal);
    },
  );
});

describe('a computed value is a first-class operand', () => {
  it('chains three writers in declaration order', () => {
    const schema = compileAccepted(
      sourceOf(
        documentWith([
          {
            ruleId: 'r_chain_a',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_a',
            severity: 'block',
            evaluateOn: 'client',
            expr: 'f_num + 1',
          },
          {
            ruleId: 'r_chain_b',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_b',
            severity: 'block',
            evaluateOn: 'client',
            expr: 'f_a * 2',
          },
          {
            ruleId: 'r_chain_c',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_c',
            severity: 'block',
            evaluateOn: 'client',
            expr: 'f_b + 3',
          },
        ]),
      ),
    );
    const input: EvaluationInput = { values: { f_num: 2 } };
    const report = evaluate(schema, input, {});
    const state = describeFormState(schema, input, {});

    // The artifact keeps declaration order, and each writer reads the value the one before it
    // produced rather than the (absent) submission.
    expect((schema.rules ?? []).map((rule) => rule.ruleId)).toEqual([
      'r_chain_a',
      'r_chain_b',
      'r_chain_c',
    ]);
    expect([
      ruleOf(report, 'r_chain_a').value,
      ruleOf(report, 'r_chain_b').value,
      ruleOf(report, 'r_chain_c').value,
    ]).toEqual([3, 6, 9]);
    expect(fieldOf(state, 'f_a').computation).toEqual({ kind: 'value', value: 3 });
    expect(fieldOf(state, 'f_b').computation).toEqual({ kind: 'value', value: 6 });
    expect(fieldOf(state, 'f_c').computation).toEqual({ kind: 'value', value: 9 });
  });

  it('propagates UNKNOWN from an absent operand, never 0 or an empty string', () => {
    const schema = compileAccepted(
      sourceOf(
        documentWith([
          {
            ruleId: 'r_compute_number',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_a',
            severity: 'block',
            evaluateOn: 'client',
            expr: 'f_absent + 1',
          },
          {
            ruleId: 'r_compute_text',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_note',
            severity: 'block',
            evaluateOn: 'client',
            expr: 'lower(f_absent_text)',
          },
          {
            ruleId: 'r_check_number',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_a',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'msg.ok',
            expr: 'f_a > 0',
          },
        ]),
      ),
    );
    const input: EvaluationInput = { values: {} };
    const report = evaluate(schema, input, {});
    const state = describeFormState(schema, input, {});

    expect(ruleOf(report, 'r_compute_number').status).toBe('UNKNOWN');
    expect(ruleOf(report, 'r_compute_number').value).toBeNull();
    expect(ruleOf(report, 'r_compute_text').status).toBe('UNKNOWN');
    expect(ruleOf(report, 'r_compute_text').value).toBeNull();
    // The validation reads the undetermined computation, so it is undecided rather than passed.
    expect(ruleOf(report, 'r_check_number').status).toBe('UNKNOWN');

    expect(fieldOf(state, 'f_a').computation).toEqual({
      kind: 'undetermined',
      status: 'UNKNOWN',
    });
    expect(fieldOf(state, 'f_note').computation).toEqual({
      kind: 'undetermined',
      status: 'UNKNOWN',
    });
    expect(state.verdict).toBe('UNDETERMINED');
    expect(state.undeterminedChecks).toContainEqual(
      expect.objectContaining({ kind: 'rule', ruleId: 'r_check_number', fieldId: 'f_a' }),
    );
    expect(state.undeterminedComputations).toEqual(
      expect.arrayContaining([{ fieldId: 'f_a' }, { fieldId: 'f_note' }]),
    );
  });
});

describe('an item writer feeds a record aggregate and a gate', () => {
  const RULE_ROW_TOTAL = 'r_row_total';
  const RULE_SUM = 'r_sum_totals';
  const RULE_COUNT = 'r_count_positive';
  const RULE_GATE = 'r_close_gate';
  const GATE_ITEM = 'i_total';

  function aggregateDocument(): CompiledSchema {
    return compileAccepted(
      sourceOf(
        documentWith(
          [
            {
              ruleId: RULE_ROW_TOTAL,
              kind: 'compute',
              scope: 'item',
              fieldId: 'f_rows',
              targetFieldId: 'f_total',
              severity: 'block',
              evaluateOn: 'client',
              expr: '$it.f_qty * 2',
            },
            {
              ruleId: RULE_SUM,
              kind: 'validate',
              scope: 'record',
              severity: 'block',
              evaluateOn: 'client',
              messageKey: 'msg.ok',
              expr: 'sum(r in f_rows: r.f_total) == 12',
            },
            {
              ruleId: RULE_COUNT,
              kind: 'validate',
              scope: 'record',
              severity: 'warn',
              evaluateOn: 'client',
              messageKey: 'msg.ok',
              expr: 'count_where(r in f_rows: r.f_total > 0) == 2',
            },
            {
              ruleId: RULE_GATE,
              kind: 'gate',
              scope: 'record',
              severity: 'block',
              evaluateOn: 'client',
              messageKey: 'msg.gate',
              expr: 'sum(r in f_rows: r.f_total) == 12',
              gate: {
                hard: false,
                items: [
                  {
                    itemId: GATE_ITEM,
                    expr: 'sum(r in f_rows: r.f_total) == 12',
                    messageKey: 'msg.gate',
                  },
                ],
              },
            },
          ],
          { primaryGateId: RULE_GATE },
        ),
      ),
    );
  }

  function totalsInput(firstQuantity: number, secondQuantity: number): EvaluationInput {
    return {
      values: {
        f_rows: [
          // The submitted totals are stale; the writer is the sole authority.
          { f_key: 'a', f_qty: firstQuantity, f_total: 999 },
          { f_key: 'b', f_qty: secondQuantity, f_total: 999 },
        ],
      },
    };
  }

  it('reads the written row values in sum, count_where and the gate', () => {
    const schema = aggregateDocument();
    const input = totalsInput(2, 4);
    const report = evaluate(schema, input, {});
    const state = describeFormState(schema, input, {});

    expect(
      Object.fromEntries(
        resultsOf(report, RULE_ROW_TOTAL).map((result) => [String(result.rowKey), result.value]),
      ),
    ).toEqual({ a: 4, b: 8 });
    expect(ruleOf(report, RULE_SUM).status).toBe('PASS');
    expect(ruleOf(report, RULE_COUNT).status).toBe('PASS');
    expect(gateItemOf(report, RULE_GATE, GATE_ITEM).status).toBe('PASS');
    expect(ruleOf(report, RULE_GATE).status).toBe('PASS');

    expect(rowOf(fieldOf(state, 'f_total'), 'a').computation).toEqual({
      kind: 'value',
      value: 4,
    });
    expect(rowOf(fieldOf(state, 'f_total'), 'b').computation).toEqual({
      kind: 'value',
      value: 8,
    });
    expect(state.verdict).toBe('SUBMIT');
  });

  it('feeds the same aggregate a different answer when the rows change', () => {
    const schema = aggregateDocument();
    const input = totalsInput(3, 4);
    const report = evaluate(schema, input, {});
    const state = describeFormState(schema, input, {});

    expect(ruleOf(report, RULE_SUM).status).toBe('FAIL');
    expect(gateItemOf(report, RULE_GATE, GATE_ITEM).status).toBe('FAIL');
    expect(ruleOf(report, RULE_GATE).status).toBe('FAIL');
    // `count_where` still counts both positive computed totals.
    expect(ruleOf(report, RULE_COUNT).status).toBe('PASS');
    expect(state.verdict).toBe('BLOCKED');
    expect(state.blockers).toContainEqual(
      expect.objectContaining({ kind: 'rule', ruleId: RULE_SUM }),
    );
    expect(state.blockers).toContainEqual(
      expect.objectContaining({ kind: 'gate', gateId: RULE_GATE, itemId: GATE_ITEM }),
    );
  });
});

describe('a default computation yields to an override and returns when it is removed', () => {
  const OVERRIDE_RECORD = {
    f_o_original: 'draft',
    f_o_reason: 'MANUAL',
    f_o_note: 'typed by the user',
    f_o_actor: 'user_1',
  };
  const RULE_DEFAULT = 'r_default_note';

  const defaultDocument = (): CompiledSchema =>
    compileAccepted(
      sourceOf(
        documentWith([
          {
            ruleId: RULE_DEFAULT,
            kind: 'defaultCompute',
            scope: 'field',
            fieldId: 'f_default',
            overrideFieldId: 'f_override',
            severity: 'block',
            evaluateOn: 'client',
            expr: '"draft"',
          },
        ]),
      ),
    );

  it.each([
    {
      label: 'an active override keeps the written value',
      values: { f_default: 'typed', f_override: OVERRIDE_RECORD },
      expected: 'typed' as const,
      overridden: true,
    },
    {
      label: 'a removed override restores the default',
      values: { f_default: 'typed', f_override: null },
      expected: 'draft' as const,
      overridden: false,
    },
    {
      label: 'an absent override keeps the default in force',
      values: { f_default: 'typed' },
      expected: 'draft' as const,
      overridden: false,
    },
  ])('$label', ({ values, expected, overridden }) => {
    const schema = defaultDocument();
    const input: EvaluationInput = { values };
    const report = evaluate(schema, input, {});
    const state = describeFormState(schema, input, {});

    expect(ruleOf(report, RULE_DEFAULT).status).toBe('PASS');
    expect(ruleOf(report, RULE_DEFAULT).value).toBe(expected);
    expect(fieldOf(state, 'f_default').computation).toEqual(
      overridden
        ? { kind: 'value', value: expected, overridden: true }
        : { kind: 'value', value: expected },
    );
  });
});

describe('a gate composes every outcome, and an approval settles its own gate alone', () => {
  const RULE_OK = 'r_gate_ready';
  const RULE_SERVER = 'r_gate_server';
  const GATE_A = 'r_gate_primary';
  const GATE_B = 'r_gate_other';

  function twoGateDocument(): CompiledSchema {
    return compileAccepted(
      sourceOf(
        documentWith(
          [
            {
              ruleId: RULE_OK,
              kind: 'validate',
              scope: 'field',
              fieldId: 'f_num',
              severity: 'warn',
              evaluateOn: 'client',
              messageKey: 'msg.ok',
              expr: 'true',
            },
            {
              ruleId: RULE_SERVER,
              kind: 'validate',
              scope: 'record',
              severity: 'block',
              evaluateOn: 'server',
              messageKey: 'msg.ok',
              expr: 'true',
            },
            {
              ruleId: GATE_A,
              kind: 'gate',
              scope: 'record',
              severity: 'block',
              evaluateOn: 'client',
              messageKey: 'msg.gate',
              expr: 'true',
              gate: {
                hard: false,
                items: [
                  // `rule_ok` folds a named rule's admission outcome; the local rule passes.
                  { itemId: 'i_pass', expr: 'rule_ok("r_gate_ready")', messageKey: 'msg.gate' },
                  { itemId: 'i_fail', expr: 'false', messageKey: 'msg.gate' },
                  // An absent operand leaves the comparison undecided.
                  { itemId: 'i_unknown', expr: 'f_absent > 0', messageKey: 'msg.gate' },
                  // The server-tier rule is a handoff on this device.
                  {
                    itemId: 'i_deferred',
                    expr: 'rule_ok("r_gate_server")',
                    messageKey: 'msg.gate',
                  },
                  // `no_blocking` folds the other rules of a kind; none is declared.
                  { itemId: 'i_clean', expr: 'no_blocking("required")', messageKey: 'msg.gate' },
                ],
              },
            },
            {
              ruleId: GATE_B,
              kind: 'gate',
              scope: 'record',
              severity: 'block',
              evaluateOn: 'client',
              messageKey: 'msg.gate',
              expr: 'true',
              gate: {
                hard: false,
                items: [{ itemId: 'i_other_fail', expr: 'false', messageKey: 'msg.gate' }],
              },
            },
          ],
          { primaryGateId: GATE_A },
        ),
      ),
    );
  }

  it('states each item outcome and names the blockers and the open question', () => {
    const schema = twoGateDocument();
    const values = {};
    const report = evaluate(schema, { values }, {});
    const state = describeFormState(schema, { values }, {});

    expect(
      Object.fromEntries(
        gateItemsOf(report.gates?.[GATE_A]).map((item) => [item.itemId, item.status]),
      ),
    ).toEqual({
      i_pass: 'PASS',
      i_fail: 'FAIL',
      i_unknown: 'UNKNOWN',
      i_deferred: 'DEFERRED',
      i_clean: 'PASS',
    });
    expect(gateItemOf(report, GATE_B, 'i_other_fail').status).toBe('FAIL');

    expect(state.verdict).toBe('BLOCKED');
    expect(state.hasDeferredChecks).toBe(true);
    expect(state.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'gate', gateId: GATE_A, itemId: 'i_fail' }),
        expect.objectContaining({ kind: 'gate', gateId: GATE_B, itemId: 'i_other_fail' }),
      ]),
    );
    expect(state.undeterminedChecks).toContainEqual({
      kind: 'gate',
      gateId: GATE_A,
      itemId: 'i_unknown',
    });
  });

  it('waives the approved gate alone and leaves the other gate blocking', () => {
    const schema = twoGateDocument();
    const values = {};
    const input: EvaluationInput = { values };
    const report = evaluate(schema, input, {});
    const gateResult = ruleOf(report, GATE_A);
    const override: GateOverride = {
      gateId: GATE_A,
      actor: 'operator_1',
      reasonCode: 'REVIEW_APPROVAL',
      inputHash: gateInputHash(schema, input, {}, report, GATE_A),
      ruleHash: gateResult.ruleHash,
      behaviorHash: report.behaviorHash,
    };

    const decided = evaluateGate(schema, input, {}, [override]);
    expect(decided.hasGate).toBe(true);
    if (!decided.hasGate) return;

    expect(decided.outcome).toBe('OVERRIDDEN');
    expect(decided.overrides.accepted).toHaveLength(1);
    expect(ruleOf(decided.report, GATE_A).status).toBe('PASS');
    expect(ruleOf(decided.report, GATE_B).status).toBe('FAIL');
    // The approved gate keeps the item verdicts it earned; the approval is not an absolution
    // of the facts, only of the gate's decision.
    expect(gateItemOf(decided.report, GATE_A, 'i_fail').status).toBe('FAIL');
    expect(gateItemOf(decided.report, GATE_B, 'i_other_fail').status).toBe('FAIL');
    expect(decided.report.gates?.[GATE_A]).toMatchObject({
      overrides: [expect.objectContaining({ gateId: GATE_A })],
    });
    expect(decided.report.gates?.[GATE_B]).not.toHaveProperty('overrides');
    expect(decided.report.status).toBe('FAIL');
  });
});

describe('a screen reads a computed value and states its reasons', () => {
  const RULE_SCREEN = 'r_screen_review';
  const RULE_COMPUTE = 'r_screen_age';

  function screenDocument(): CompiledSchema {
    return compileAccepted(
      sourceOf(
        documentWith(
          [
            {
              ruleId: RULE_COMPUTE,
              kind: 'compute',
              scope: 'field',
              fieldId: 'f_a',
              severity: 'block',
              evaluateOn: 'client',
              expr: 'f_num + 1',
            },
            {
              ruleId: RULE_SCREEN,
              kind: 'screen',
              scope: 'record',
              severity: 'block',
              evaluateOn: 'client',
              messageKey: 'msg.screen',
              expr: 'f_a >= 18',
              reasons: [{ code: 'AGE_REVIEW', messageKey: 'msg.reason', when: 'f_a < 18' }],
            },
          ],
          { primaryScreenId: RULE_SCREEN },
        ),
      ),
    );
  }

  it('decides from the computation and reports the declared reason', () => {
    const schema = screenDocument();
    const input: EvaluationInput = { values: { f_num: 16 } };
    const report = evaluate(schema, input, {});
    const state = describeFormState(schema, input, {});

    // `f_a` is 17, so the screen fails and the reason's condition holds.
    expect(ruleOf(report, RULE_COMPUTE).value).toBe(17);
    expect(report.screens?.[RULE_SCREEN]).toEqual({
      outcome: 'SCREEN_FAIL',
      reasons: [{ code: 'AGE_REVIEW', messageKey: 'msg.reason' }],
    });
    expect(ruleOf(report, RULE_SCREEN).status).toBe('FAIL');

    expect(state.verdict).toBe('BLOCKED');
    expect(state.screens).toContainEqual(
      expect.objectContaining({
        screenId: RULE_SCREEN,
        outcome: 'SCREEN_FAIL',
        reasons: [{ code: 'AGE_REVIEW', messageKey: 'msg.reason' }],
      }),
    );
    expect(state.blockers).toContainEqual(
      expect.objectContaining({
        kind: 'screen',
        screenId: RULE_SCREEN,
        outcome: 'SCREEN_FAIL',
        reasons: [{ code: 'AGE_REVIEW', messageKey: 'msg.reason' }],
      }),
    );
    expect(submissionVerdict(schema, { values: { f_num: 16 } }, {}).outcome).toBe('BLOCKED');
  });
});
