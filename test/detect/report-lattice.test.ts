import { describe, expect, it } from 'vitest';
import { evaluate, evaluateGate, gateInputHash, gateItemsOf } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  EvaluationReport,
  ExprNode,
  GateOverride,
  Outcome,
  RuleKind,
  Severity,
} from '@azx-pbc/axiom-runtime';

/**
 * The report lattice, stated cell by cell and checked against the clause rather than against
 * the implementation.
 *
 * Three queries read one classification: `report.status` folds what counts against the record,
 * `no_blocking(kind)` answers whether anything of that kind does, and `rule_ok(ruleId)` reads
 * the named rule's own four-valued outcome (`spec/semantics/rules-v1.md` `RULES-1.1.5`,
 * `RULES-1.1.9`, `RULES-2.1.15`; `spec/semantics/expr-v1.md` `EXPR-15.1.7`). The expectation
 * below is written from the clause text:
 *
 * - only a `block`-severity result participates, so a `warn` or `info` rule never does;
 * - a `FAIL` of `visible`, `required` or `enabled` states a branch and blocks nothing;
 * - every `UNKNOWN` and `DEFERRED` result of a `block` rule blocks, because nothing was decided;
 * - `rule_ok` preserves the outcome it reads and `no_blocking` answers `false` exactly when a
 *   `block` result blocks, so the two queries cannot disagree with `report.status` about one
 *   result;
 * - a diagnostic folds as `UNKNOWN` when its own severity is `block` (`ENGINE-3.1.7`).
 *
 * The matrix runs over kind × outcome × severity × scope. The scopes given for a kind are the
 * ones the clause admits and a fixture can express: an item-scoped `visible`, `gate` or `screen`
 * is refused by the compiler (`RULES-1.1.10`), and `compute`/`defaultCompute` never report a
 * decided `FAIL` because they report a produced value or an undetermined one (`RULES-2.1.7`).
 *
 * Severity alignment: the cell `gate` + `UNKNOWN` + `warn`/`info` previously disagreed with the
 * clause: `no_blocking('gate')` answered `PASS` (the rule's severity is `warn`, so
 * `noBlockingFor` skips it) while `report.status` answered `UNKNOWN`, because the same rule's
 * undecidedness was also recorded as a `block`-severity `UNDETERMINED` diagnostic and
 * `reportStatus` folds every block diagnostic. `RULES-1.1.5` says a `warn` or `info` rule never
 * counts and that `report.status` and `no_blocking` "cannot disagree about one result"; the code
 * read `RULES-2.1.2` ("`UNKNOWN` BLOCKS with `UNDETERMINED`") as forcing a block diagnostic.
 * The clause set is repaired rather than the fold: a gate's `UNDETERMINED` cause carries the
 * gate's own effective severity (`RULES-1.1.5`, `RULES-2.1.2`), so a `warn`/`info` gate reports
 * the cause and still leaves the report `PASS`, exactly as `no_blocking` answers for it. The
 * cause is never *missing* — only a `block` gate's cause blocks.
 */

const RULE_ID = 'r_cell';
const OBSERVER_GATE_ID = 'r_observer_gate';

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const FALSE: ExprNode = { kind: 'literal', domain: 'boolean', value: false };
const int = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const path = (name: string): ExprNode => ({ kind: 'path', path: name });
const greater = (left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op: '>',
  args: [left, right],
});
const listOfInts = (...values: readonly number[]): ExprNode => ({
  kind: 'list',
  items: values.map(int),
});
const ruleRef = (op: 'rule_ok' | 'no_blocking', name: string): ExprNode => ({
  kind: 'call',
  op,
  args: [{ kind: 'literal', domain: 'string', value: name }],
});

/**
 * The override companion a `defaultCompute` names (`RULES-2.1.8`). It is declared and never
 * supplied, so no override is active and the default applies: the matrix is about the lattice,
 * not about overrides, which the dedicated cases below cover.
 */
const overrideMembers: readonly CompiledField[] = [
  { fieldId: 'f_original', primitive: 'string', control: 'text' },
  { fieldId: 'f_reason', primitive: 'string', control: 'text' },
  { fieldId: 'f_note', primitive: 'string', control: 'text' },
  { fieldId: 'f_actor', primitive: 'string', control: 'text' },
];

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
  // Declared and never supplied: a read of it decides nothing, so a rule reading it is
  // `UNKNOWN` rather than refuted.
  { fieldId: 'f_absent', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_nums', primitive: 'array', items: { primitive: 'integer' } },
  { fieldId: 'f_amount_override', primitive: 'record', fields: overrideMembers },
  { fieldId: 'f_nums_override', primitive: 'record', fields: overrideMembers },
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row_key' },
    fields: [
      { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_extra', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_qty_override', primitive: 'record', fields: overrideMembers },
    ],
  },
];

function schema(
  rules: readonly CompiledRule[],
  extra: Partial<CompiledSchema> = {},
): CompiledSchema {
  return {
    schemaId: 'test_report_lattice',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    rules,
    ...extra,
  };
}

const KINDS = [
  'validate',
  'visible',
  'required',
  'enabled',
  'compute',
  'defaultCompute',
  'gate',
  'screen',
] as const;

const SEVERITIES = ['block', 'warn', 'info'] as const;
const STATUSES = ['PASS', 'FAIL', 'UNKNOWN', 'DEFERRED'] as const;

type CellScope = 'field' | 'record' | 'array' | 'item';

interface Cell {
  readonly kind: RuleKind;
  readonly scope: CellScope;
  readonly status: Outcome;
  readonly severity: Severity;
}

/** The scopes each kind may declare and a fixture can express. */
const SCOPES: Readonly<Record<RuleKind, readonly CellScope[]>> = {
  validate: ['field', 'record', 'array', 'item'],
  visible: ['field', 'record'],
  required: ['field', 'record', 'array', 'item'],
  enabled: ['field', 'record', 'array', 'item'],
  compute: ['field', 'array', 'item'],
  defaultCompute: ['field', 'array', 'item'],
  gate: ['record'],
  screen: ['record'],
};

/** `compute`/`defaultCompute` report a produced value or an undetermined one, never `FAIL`. */
function statusesOf(kind: RuleKind): readonly Outcome[] {
  return kind === 'compute' || kind === 'defaultCompute'
    ? ['PASS', 'UNKNOWN', 'DEFERRED']
    : STATUSES;
}

function cells(): readonly Cell[] {
  return KINDS.flatMap((kind) =>
    SCOPES[kind].flatMap((scope) =>
      statusesOf(kind).flatMap((status) =>
        SEVERITIES.map((severity) => ({ kind, scope, status, severity })),
      ),
    ),
  );
}

/** RULES-1.1.5, read off the clause: whether one result counts against the record. */
function blocks(kind: RuleKind, status: Outcome, severity: Severity): boolean {
  if (severity !== 'block') return false;
  if (status === 'PASS') return false;
  if (status === 'FAIL') {
    return kind !== 'visible' && kind !== 'required' && kind !== 'enabled';
  }
  return true;
}

/**
 * The expression that makes the rule report the cell's outcome, at the cell's scope. An item
 * rule reads its own row's quantity, so `PASS` and `FAIL` differ by the rows rather than by the
 * expression: `f_qty > 0` is decided either way, and only an undecided read stays `UNKNOWN`.
 */
function exprFor(cell: Cell): ExprNode {
  if (cell.scope === 'item') {
    return cell.status === 'UNKNOWN' ? path('$it.f_extra') : greater(path('$it.f_qty'), int(0));
  }
  if (cell.status === 'FAIL') return FALSE;
  if (cell.status === 'UNKNOWN') return path('f_absent');
  return TRUE;
}

function fieldIdFor(scope: CellScope): string | undefined {
  switch (scope) {
    case 'field':
      return 'f_flag';
    case 'array':
      return 'f_nums';
    case 'item':
      return 'f_rows';
    case 'record':
      return undefined;
  }
}

/** One rule for the cell, declared as `RULES-1.1.1` and `RULES-1.1.11` require. */
function ruleFor(cell: Cell, ruleId: string = RULE_ID): CompiledRule {
  const evaluateOn = cell.status === 'DEFERRED' ? ('server' as const) : ('client' as const);
  const fieldId = fieldIdFor(cell.scope);
  switch (cell.kind) {
    case 'compute':
    case 'defaultCompute': {
      const target =
        cell.scope === 'array' ? 'f_nums' : cell.scope === 'item' ? 'f_rows' : 'f_amount';
      const expr =
        cell.status === 'PASS'
          ? cell.scope === 'array'
            ? listOfInts(1, 2)
            : int(1)
          : path(cell.scope === 'item' ? '$it.f_extra' : 'f_absent');
      return {
        ruleId,
        kind: cell.kind,
        scope: cell.scope,
        fieldId: target,
        ...(cell.scope === 'item' ? { targetFieldId: 'f_qty' } : {}),
        ...(cell.kind === 'defaultCompute'
          ? {
              overrideFieldId:
                cell.scope === 'array'
                  ? 'f_nums_override'
                  : cell.scope === 'item'
                    ? 'f_qty_override'
                    : 'f_amount_override',
            }
          : {}),
        severity: cell.severity,
        evaluateOn,
        expr,
      };
    }
    case 'gate':
      return {
        ruleId,
        kind: 'gate',
        scope: 'record',
        severity: cell.severity,
        evaluateOn,
        expr: exprFor(cell),
        messageKey: 'gate.cell',
        gate: {
          hard: true,
          items: [{ itemId: 'i_cell', expr: TRUE, messageKey: 'gate.cell' }],
        },
      };
    case 'screen':
      return {
        ruleId,
        kind: 'screen',
        scope: 'record',
        severity: cell.severity,
        evaluateOn,
        expr: exprFor(cell),
        messageKey: 'screen.cell',
      };
    case 'validate':
      return {
        ruleId,
        kind: 'validate',
        scope: cell.scope,
        ...(fieldId === undefined ? {} : { fieldId }),
        ...(cell.scope === 'item' ? { targetFieldId: 'f_qty' } : {}),
        severity: cell.severity,
        evaluateOn,
        expr: exprFor(cell),
        messageKey: 'validate.cell',
      };
    case 'visible':
    case 'required':
    case 'enabled':
      // `visible` and `enabled` decide their targets through `fieldIds` at record scope
      // (`RULES-1.1.4`); the single-target spelling is used everywhere else.
      return cell.scope === 'record'
        ? {
            ruleId,
            kind: cell.kind,
            scope: 'record',
            fieldIds: ['f_flag'],
            severity: cell.severity,
            evaluateOn,
            expr: exprFor(cell),
          }
        : {
            ruleId,
            kind: cell.kind,
            scope: cell.scope,
            ...(fieldId === undefined ? {} : { fieldId }),
            ...(cell.scope === 'item' ? { targetFieldId: 'f_qty' } : {}),
            severity: cell.severity,
            evaluateOn,
            expr: exprFor(cell),
          };
  }
}

/** The rows that make an item cell decide what the cell says. */
function valuesFor(cell: Cell): Readonly<Record<string, unknown>> {
  if (cell.scope !== 'item') return {};
  switch (cell.status) {
    case 'PASS':
    case 'DEFERRED':
      return {
        f_rows: [
          { f_row_key: 'r_1', f_qty: 1 },
          { f_row_key: 'r_2', f_qty: 2 },
        ],
      };
    case 'FAIL':
      return {
        f_rows: [
          { f_row_key: 'r_1', f_qty: 0 },
          { f_row_key: 'r_2', f_qty: 0 },
        ],
      };
    case 'UNKNOWN':
      return { f_rows: [{ f_row_key: 'r_1' }, { f_row_key: 'r_2' }] };
  }
}

/**
 * The statuses the clause says the rule's results carry. An item rule answers once per row
 * (`RULES-1.1.10`), except a server-tier rule whose rows this device never reads: it reports one
 * `DEFERRED` result against the array (`RULES-1.1.6`).
 */
function resultStatuses(cell: Cell): readonly Outcome[] {
  if (cell.scope !== 'item' || cell.status === 'DEFERRED') return [cell.status];
  return [cell.status, cell.status];
}

/** The gate that asks both queries about the cell's rule. */
function observerGate(kind: RuleKind): CompiledRule {
  return {
    ruleId: OBSERVER_GATE_ID,
    kind: 'gate',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    expr: TRUE,
    messageKey: 'gate.observer',
    gate: {
      // Not hard: the observer gate only reads, and a hard gate would refuse overrides pointlessly.
      hard: false,
      items: [
        {
          itemId: 'i_rule_ok',
          expr: ruleRef('rule_ok', RULE_ID),
          messageKey: 'gate.observer',
        },
        {
          itemId: 'i_no_blocking',
          expr: ruleRef('no_blocking', kind),
          messageKey: 'gate.observer',
        },
      ],
    },
  };
}

function observerItemStatuses(report: EvaluationReport): readonly Outcome[] {
  const items = gateItemsOf(report.gates?.[OBSERVER_GATE_ID]);
  const statuses = items.map((item) => item.status);
  if (statuses.length !== 2) throw new Error('the observer gate states no items');
  return statuses;
}

describe('the report lattice, cell by cell', () => {
  it.each(cells())(
    'states $kind/$scope $status at $severity: RULES-1.1.5, RULES-1.1.9, EXPR-15.1.7',
    (cell) => {
      const rule = ruleFor(cell);
      // The lattice includes the `DEFERRED` answer, which is a server rule observed on a device:
      // state the device explicitly, because a run that names no tier uses the server default.
      const report = evaluate(schema([rule]), { values: valuesFor(cell) }, { tier: 'client' });

      // The report states every result the rule produced, at the severity it declares
      // (`RULES-1.1.5`: an implementation MUST report the effective severity).
      const results = report.rules.filter((result) => result.ruleId === RULE_ID);
      expect(results.map((result) => result.status)).toEqual(resultStatuses(cell));
      expect([...new Set(results.map((result) => result.severity))]).toEqual([cell.severity]);

      // `rule_ok` preserves the outcome; `no_blocking` folds the same classification the
      // record's status does (`RULES-1.1.9`, `EXPR-15.1.7`).
      const blocking = blocks(cell.kind, cell.status, cell.severity);
      if (cell.kind === 'gate' && cell.status === 'UNKNOWN') {
        // The undecidedness is stated twice: as the rule result, and as the gate's own
        // `UNDETERMINED` cause. The cause is exactly as blocking as the gate that states it
        // (`RULES-1.1.5`): a `warn` or `info` gate reports it at its own severity, so it is
        // stated without folding, and a block gate's cause folds as `block`.
        expect(report.diagnostics).toContainEqual(
          expect.objectContaining({ code: 'UNDETERMINED', severity: cell.severity }),
        );
      }
      const observed = evaluate(
        schema([rule, observerGate(cell.kind)]),
        { values: valuesFor(cell) },
        { tier: 'client' },
      );
      const [ruleOk, noBlocking] = observerItemStatuses(observed);
      expect(ruleOk).toBe(cell.status);
      expect(noBlocking).toBe(blocking ? 'FAIL' : 'PASS');

      // `report.status` folds the block results and the block diagnostics (`ENGINE-3.1.7`).
      // `RULES-1.1.5` promises this fold and `no_blocking` "cannot disagree about one result":
      // a gate's `UNDETERMINED` cause carries the gate's own effective severity
      // (`packages/runtime/src/eval/rule/execution.ts:295`), and this fold reads each
      // diagnostic's own severity (`packages/runtime/src/eval/seal.ts:126`), so a `warn`/`info`
      // gate reports the cause and leaves the report exactly where `no_blocking` leaves it.
      // `noBlockingFor` skips only the rule asking the question
      // (`packages/runtime/src/eval/rule/execution.ts:473`), so a block rule in progress for any
      // other reason is a cycle and fails closed (`RULES-1.1.9`).
      expect(
        report.status,
        `report.status must agree with no_blocking (${noBlocking}) about ${cell.kind}/${cell.scope} ${cell.status} at ${cell.severity}`,
      ).toBe(blocking ? cell.status : 'PASS');
    },
  );

  it('folds no result at all to PASS, because all([]) is PASS (RULES-1.1.9)', () => {
    const emptyArray: Cell = { kind: 'validate', scope: 'item', status: 'PASS', severity: 'block' };
    const rule = ruleFor(emptyArray);
    const report = evaluate(schema([rule]), { values: { f_rows: [] } }, {});
    // No row ran, so the rule produced no result and neither query sees one.
    expect(report.rules).toEqual([]);
    expect(report.status).toBe('PASS');
    const observed = evaluate(
      schema([rule, observerGate('validate')]),
      { values: { f_rows: [] } },
      {},
    );
    expect(observerItemStatuses(observed)).toEqual(['PASS', 'PASS']);
  });

  it('reports an absent list once, undetermined, against the array (RULES-2.1.15)', () => {
    const cell: Cell = { kind: 'validate', scope: 'item', status: 'UNKNOWN', severity: 'block' };
    const report = evaluate(schema([ruleFor(cell)]), { values: {} }, {});
    expect(report.rules).toHaveLength(1);
    expect(report.rules[0]).toMatchObject({ status: 'UNKNOWN' });
    expect(report.rules[0]?.rowKey).toBeUndefined();
    expect(report.status).toBe('UNKNOWN');
  });

  it('does not fold the deferral notice a server rule records (RULES-1.1.6)', () => {
    // The notice is `info`, so a `warn` server rule must not block through it.
    for (const severity of ['warn', 'info'] as const) {
      const cell: Cell = { kind: 'validate', scope: 'field', status: 'DEFERRED', severity };
      const report = evaluate(schema([ruleFor(cell)]), { values: {} }, { tier: 'client' });
      expect(report.rules[0]).toMatchObject({ status: 'DEFERRED', severity });
      expect(report.diagnostics).toContainEqual(
        expect.objectContaining({ code: 'DEFERRED_SERVER_CHECK', severity: 'info' }),
      );
      expect(report.status).toBe('PASS');
    }
  });

  it('folds a block diagnostic as UNKNOWN whatever rule carried it (ENGINE-3.1.7)', () => {
    // `1 + "x"` is an engine refusal rather than a decided `FAIL` (`RULES-2.1.9`), and the
    // diagnostic it records is `block`, so even a `warn` rule cannot leave the report `PASS`.
    const rule: CompiledRule = {
      ruleId: RULE_ID,
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_amount',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'validate.cell',
      expr: {
        kind: 'call',
        op: '+',
        args: [int(1), { kind: 'literal', domain: 'string', value: 'x' }],
      },
    };
    const report = evaluate(schema([rule]), { values: {} }, {});
    expect(report.rules[0]).toMatchObject({ status: 'UNKNOWN', severity: 'warn' });
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'ENGINE_ERROR', severity: 'block' }),
    );
    expect(report.status).toBe('UNKNOWN');
  });
});

describe('a screen referral reports FAIL, so report folds it (RULES-2.1.3)', () => {
  it('folds SCREEN_REFER as FAIL and no_blocking as false', () => {
    const screen: CompiledRule = {
      ruleId: RULE_ID,
      kind: 'screen',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'screen.cell',
      expr: TRUE,
      referWhen: TRUE,
    };
    const report = evaluate(schema([screen]), { values: {} }, {});
    expect(report.screens?.[RULE_ID]).toMatchObject({ outcome: 'SCREEN_REFER' });
    expect(report.rules[0]?.status).toBe('FAIL');
    expect(report.status).toBe('FAIL');
    const observed = evaluate(schema([screen, observerGate('screen')]), { values: {} }, {});
    expect(observerItemStatuses(observed)).toEqual(['FAIL', 'FAIL']);
  });
});

describe('a hidden field still states its rules (RULES-2.1.10)', () => {
  it('reports the validate result about a field a visible rule hides and excludes', () => {
    const hide: CompiledRule = {
      ruleId: 'r_hide',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_flag',
      severity: 'block',
      evaluateOn: 'client',
      expr: FALSE,
    };
    const check: CompiledRule = {
      ruleId: 'r_check',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_flag',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.cell',
      expr: FALSE,
    };
    const report = evaluate(
      schema([hide, check], { onHide: 'exclude' }),
      {
        values: { f_flag: false },
      },
      {},
    );
    // Hiding is presentation: the rule about the hidden field is still a fact of the record,
    // and only the branch `FAIL` of the `visible` rule stays out of the fold.
    expect(report.rules.map((result) => [result.ruleId, result.status])).toEqual([
      ['r_check', 'FAIL'],
      ['r_hide', 'FAIL'],
    ]);
    expect(report.status).toBe('FAIL');
  });
});

describe('an item rule over an array this device may not read', () => {
  it('reports one undetermined result against the array, keyed by no row (RULES-1.1.10)', () => {
    const cell: Cell = { kind: 'validate', scope: 'item', status: 'PASS', severity: 'block' };
    const rule = ruleFor(cell);
    const report = evaluate(
      schema([rule]),
      {
        values: {
          f_rows: [
            { f_row_key: 'r_1', f_qty: 1 },
            { f_row_key: 'r_2', f_qty: 2 },
          ],
        },
        access: [{ fieldId: 'f_rows', rowKey: 'r_2', access: 'hidden' }],
      },
      {},
    );
    // No row can be named, so no row result is invented: the rule answers once against the
    // array, and that answer is not `PASS`.
    expect(report.rules).toHaveLength(1);
    expect(report.rules[0]).toMatchObject({ status: 'UNKNOWN' });
    expect(report.rules[0]?.rowKey).toBeUndefined();
    expect(report.status).toBe('UNKNOWN');
    const observed = evaluate(
      schema([rule, observerGate('validate')]),
      {
        values: {
          f_rows: [
            { f_row_key: 'r_1', f_qty: 1 },
            { f_row_key: 'r_2', f_qty: 2 },
          ],
        },
        access: [{ fieldId: 'f_rows', rowKey: 'r_2', access: 'hidden' }],
      },
      {},
    );
    expect(observerItemStatuses(observed)).toEqual(['UNKNOWN', 'FAIL']);
  });

  it('defers an array the server withheld rather than reading absence', () => {
    const cell: Cell = { kind: 'validate', scope: 'item', status: 'PASS', severity: 'block' };
    const rule = ruleFor(cell);
    const report = evaluate(
      schema([rule]),
      {
        values: { f_rows: [{ f_row_key: 'r_1', f_qty: 1 }] },
        redacted: [{ fieldId: 'f_rows' }],
      },
      {},
    );
    // A redacted value is deferred to the server, not read as an empty or absent list.
    expect(report.rules).toHaveLength(1);
    expect(report.rules[0]).toMatchObject({ status: 'DEFERRED' });
    expect(report.rules[0]?.rowKey).toBeUndefined();
    expect(report.status).toBe('DEFERRED');
  });
});

describe('a gate asking no_blocking("gate")', () => {
  const asker: CompiledRule = {
    ruleId: 'r_asker',
    kind: 'gate',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    expr: TRUE,
    messageKey: 'gate.asker',
    gate: {
      hard: false,
      items: [
        { itemId: 'i_gates', expr: ruleRef('no_blocking', 'gate'), messageKey: 'gate.asker' },
      ],
    },
  };

  const otherGate = (overrides: Partial<CompiledRule> = {}): CompiledRule => ({
    ruleId: 'r_other',
    kind: 'gate',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    expr: TRUE,
    messageKey: 'gate.other',
    gate: { hard: false, items: [{ itemId: 'i_f', expr: FALSE, messageKey: 'gate.other' }] },
    ...overrides,
  });

  function asks(schemaRules: readonly CompiledRule[]): Outcome {
    const report = evaluate(schema(schemaRules), { values: {} }, { tier: 'client' });
    const [item] = gateItemsOf(report.gates?.['r_asker']);
    if (item === undefined) throw new Error('the asking gate states no item');
    return item.status;
  }

  it('does not fail on the gate that is asking (the only block gate is itself)', () => {
    expect(asks([asker])).toBe('PASS');
  });

  it('fails on another block gate that fails', () => {
    // A decided `FAIL` of a gate blocks (`RULES-1.1.5`), so nothing-blocking is false.
    expect(asks([asker, otherGate()])).toBe('FAIL');
  });

  it('passes over a warn gate that fails, because a warn rule never contributes', () => {
    expect(asks([asker, otherGate({ severity: 'warn' })])).toBe('PASS');
  });

  it('fails on an undecided block gate, because nothing was decided', () => {
    expect(asks([asker, otherGate({ expr: path('f_absent') })])).toBe('FAIL');
  });

  it('fails on a block gate this device defers', () => {
    expect(asks([asker, otherGate({ evaluateOn: 'server' })])).toBe('FAIL');
  });

  it('passes over a gate its activeWhen switched off (RULES-2.1.14)', () => {
    expect(asks([asker, otherGate({ gate: { hard: false, activeWhen: FALSE, items: [] } })])).toBe(
      'PASS',
    );
  });
});

describe('an approved override rewrites its own gate alone (RULES-4.1.4)', () => {
  const failingGate: CompiledRule = {
    ruleId: 'r_gate_a',
    kind: 'gate',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    expr: TRUE,
    messageKey: 'gate.a',
    gate: { hard: false, items: [{ itemId: 'i_f', expr: FALSE, messageKey: 'gate.a' }] },
  };
  const otherGate: CompiledRule = {
    ruleId: 'r_gate_b',
    kind: 'gate',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    expr: TRUE,
    messageKey: 'gate.b',
    gate: { hard: false, items: [{ itemId: 'i_f', expr: FALSE, messageKey: 'gate.b' }] },
  };
  const input: EvaluationInput = { values: {} };

  function approvedFor(compiled: CompiledSchema, gateId: string): GateOverride {
    const report = evaluate(compiled, input, {});
    const result = report.rules.find((entry) => entry.ruleId === gateId);
    if (result === undefined) throw new Error(`no result for ${gateId}`);
    return {
      gateId,
      actor: 'operator_1',
      reasonCode: 'REVIEW_APPROVAL',
      inputHash: gateInputHash(compiled, input, {}, report, gateId),
      ruleHash: result.ruleHash,
      behaviorHash: report.behaviorHash,
    };
  }

  it('marks the approved gate PASS and leaves the other gate blocking', () => {
    const compiled = schema([failingGate, otherGate], { primaryGateId: 'r_gate_a' });
    const decided = evaluateGate(compiled, input, {}, [approvedFor(compiled, 'r_gate_a')]);
    expect(decided.hasGate).toBe(true);
    if (!decided.hasGate) return;
    expect(decided.outcome).toBe('OVERRIDDEN');
    expect(decided.report.rules.map((result) => [result.ruleId, result.status])).toEqual([
      ['r_gate_a', 'PASS'],
      ['r_gate_b', 'FAIL'],
    ]);
    // The gate's items keep the verdict they earned, and the record still blocks on the gate
    // nobody approved.
    expect(gateItemsOf(decided.report.gates?.['r_gate_a']).map((item) => item.status)).toEqual([
      'FAIL',
    ]);
    expect(decided.report.status).toBe('FAIL');
  });

  it('does not waive an undecided gate this host approved as a decided pass', () => {
    // An undecided gate records `UNDETERMINED`; the approval decides that gate, so the
    // undecidedness it approved stops folding and the record passes.
    const undecided: CompiledRule = { ...failingGate, expr: path('f_absent') };
    const compiled = schema([undecided], { primaryGateId: 'r_gate_a' });
    const decided = evaluateGate(compiled, input, {}, [approvedFor(compiled, 'r_gate_a')]);
    expect(decided.hasGate).toBe(true);
    if (!decided.hasGate) return;
    expect(decided.report.rules[0]?.status).toBe('PASS');
    expect(decided.report.status).toBe('PASS');
  });

  it('keeps an engine failure in the fold, because an approval is not an absolution', () => {
    // The refusal is `ENGINE_ERROR`, a cause the approval did not decide, so the report cannot
    // say `PASS` over it (`ENGINE-3.1.7`: a block diagnostic folds as `UNKNOWN`).
    const raising: CompiledRule = {
      ...failingGate,
      gate: {
        hard: false,
        items: [
          {
            itemId: 'i_bad',
            expr: {
              kind: 'call',
              op: '+',
              args: [int(1), { kind: 'literal', domain: 'string', value: 'x' }],
            },
            messageKey: 'gate.a',
          },
        ],
      },
    };
    const compiled = schema([raising], { primaryGateId: 'r_gate_a' });
    const decided = evaluateGate(compiled, input, {}, [approvedFor(compiled, 'r_gate_a')]);
    expect(decided.hasGate).toBe(true);
    if (!decided.hasGate) return;
    expect(decided.report.rules[0]?.status).toBe('PASS');
    expect(decided.report.diagnostics.map((entry) => entry.code)).toEqual(
      expect.arrayContaining(['ENGINE_ERROR']),
    );
    expect(decided.report.status).toBe('UNKNOWN');
  });
});
